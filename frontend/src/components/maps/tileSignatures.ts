import maplibregl from 'maplibre-gl';
import type { AddProtocolAction, RequestParameters } from 'maplibre-gl';

import api from '../../api';

/**
 * Signature Varnish requires on tile requests for one data product or vector
 * layer. The backend issues it with a ten-minute lifetime.
 */
export type TileSignature = {
  expires: number;
  secure: string;
};

/** Data product or vector layer a signature is issued for. */
export type TileSignatureTarget = {
  kind: 'dataProduct' | 'vectorLayer';
  id: string;
};

type StoredSignature = TileSignature & {
  // Local time the signature's age is measured from. A renewal counts from
  // its arrival, so the client clock's offset from the server's cannot make
  // it look older and cause repeated renewals.
  issuedAt: number;
};

type TileSignaturesResponse = {
  data_products: Record<string, TileSignature>;
  vector_layers: Record<string, TileSignature>;
};

/** URL scheme of tile templates that are signed just before each request. */
export const SIGNED_TILE_PROTOCOL = 'd2s-signed';

// Default expiration of sign_map_tile_payload in the backend
const SIGNATURE_LIFETIME_MS = 10 * 60 * 1000;
// Renew at half the lifetime, leaving time for the renewal itself
const RENEW_AFTER_MS = SIGNATURE_LIFETIME_MS / 2;
// Pause after the server refuses or fails a renewal, so a layer the user can
// no longer read does not send a renewal for every tile
const RENEWAL_PAUSE_MS = 60 * 1000;
// MAX_TILE_SIGNATURE_IDS in the backend
const MAX_IDS_PER_REQUEST = 20;

const signatures = new Map<string, StoredSignature>();
const renewalPausedUntil = new Map<string, number>();
const renewals = new Map<string, Promise<void>>();
let queuedTargets: TileSignatureTarget[] = [];
let queuedRenewal: Promise<void> | null = null;
// Set once Varnish refuses the signature headers, as a Varnish image older
// than this frontend does; tiles are then signed in the query string
let signInQuery = false;

function keyOf({ kind, id }: TileSignatureTarget): string {
  return `${kind}:${id}`;
}

function pauseRenewals(target: TileSignatureTarget): void {
  renewalPausedUntil.set(keyOf(target), Date.now() + RENEWAL_PAUSE_MS);
}

function storeSignature(
  target: TileSignatureTarget,
  signature: TileSignature,
  issuedAt: number
): void {
  const key = keyOf(target);
  const stored = signatures.get(key);
  if (stored && stored.expires >= signature.expires) return;
  signatures.set(key, { ...signature, issuedAt });
  renewalPausedUntil.delete(key);
}

/**
 * Stores a signature that arrived with an API response, unless a newer one
 * for the same data product or vector layer is already stored. The response
 * may have loaded long before, so the signature's age counts from when the
 * server issued it, if the server's clock puts that before now.
 * @param target Data product or vector layer the signature is for.
 * @param signature Signature from the API.
 */
export function rememberTileSignature(
  target: TileSignatureTarget,
  signature: TileSignature
): void {
  storeSignature(
    target,
    signature,
    Math.min(Date.now(), signature.expires * 1000 - SIGNATURE_LIFETIME_MS)
  );
}

async function requestSignatures(
  targets: TileSignatureTarget[]
): Promise<void> {
  const params = new URLSearchParams();
  targets.forEach(({ kind, id }) =>
    params.append(kind === 'dataProduct' ? 'data_product_id' : 'layer_id', id)
  );
  try {
    const { data } = await api.get<TileSignaturesResponse>(
      `/public/tile_signatures?${params.toString()}`
    );
    targets.forEach((target) => {
      const signature =
        target.kind === 'dataProduct'
          ? data.data_products[target.id]
          : data.vector_layers[target.id];
      if (signature) {
        storeSignature(target, signature, Date.now());
      } else {
        pauseRenewals(target);
      }
    });
  } catch {
    // Stored signatures stay in use until they expire
    targets.forEach(pauseRenewals);
  }
}

async function sendQueuedRenewals(): Promise<void> {
  const targets = queuedTargets;
  queuedTargets = [];
  queuedRenewal = null;
  try {
    for (let start = 0; start < targets.length; start += MAX_IDS_PER_REQUEST) {
      await requestSignatures(
        targets.slice(start, start + MAX_IDS_PER_REQUEST)
      );
    }
  } finally {
    targets.forEach((target) => renewals.delete(keyOf(target)));
  }
}

function renew(target: TileSignatureTarget): Promise<void> {
  const key = keyOf(target);
  if ((renewalPausedUntil.get(key) ?? 0) > Date.now()) {
    return Promise.resolve();
  }
  const running = renewals.get(key);
  if (running) return running;

  queuedTargets.push(target);
  // Targets asked for in the same task share one request
  queuedRenewal ??= Promise.resolve().then(sendQueuedRenewals);
  renewals.set(key, queuedRenewal);
  return queuedRenewal;
}

/**
 * Returns the stored signature for a data product or vector layer, renewing it
 * first when it is past half its lifetime or none is stored.
 * @param target Data product or vector layer to sign requests for.
 * @returns The newest signature, or null when none could be obtained.
 */
export async function getTileSignature(
  target: TileSignatureTarget
): Promise<TileSignature | null> {
  const stored = signatures.get(keyOf(target));
  if (stored && Date.now() - stored.issuedAt < RENEW_AFTER_MS) return stored;
  await renew(target);
  return signatures.get(keyOf(target)) ?? null;
}

/**
 * Returns a signature newer than one Varnish refused, renewing it if no newer
 * one is stored yet.
 * @param target Data product or vector layer to sign requests for.
 * @param refused Signature that was refused.
 * @returns A newer signature, or null when none could be obtained.
 */
export async function getTileSignatureNewerThan(
  target: TileSignatureTarget,
  refused: TileSignature
): Promise<TileSignature | null> {
  const isNewer = (signature?: TileSignature): signature is TileSignature =>
    !!signature && signature.expires > refused.expires;

  const stored = signatures.get(keyOf(target));
  if (isNewer(stored)) return stored;
  await renew(target);
  const renewed = signatures.get(keyOf(target));
  return isNewer(renewed) ? renewed : null;
}

/**
 * Returns a tile URL template that the custom protocol signs at request time.
 * @param path Same-origin path and query of the tile URL, with {z}/{x}/{y}.
 * @returns Tile URL template for a MapLibre source.
 */
export function getSignedTileTemplate(path: string): string {
  return `${SIGNED_TILE_PROTOCOL}:/${path}`;
}

/**
 * Splits a signed vector tile URL from the API into a template for the custom
 * protocol and its signature, which is stored for renewal.
 * @param layerId Vector layer the URL is for.
 * @param signedUrl Value of signed_url in the API response.
 * @returns Tile URL template for a MapLibre source.
 */
export function getVectorTileTemplate(
  layerId: string,
  signedUrl: string
): string {
  // Split as a string: URL parsing would encode the {z}/{x}/{y} placeholders
  const queryStart = signedUrl.indexOf('?');
  const path = signedUrl.slice(signedUrl.indexOf('/mvt/'), queryStart);
  const params = new URLSearchParams(signedUrl.slice(queryStart + 1));

  rememberTileSignature(
    { kind: 'vectorLayer', id: layerId },
    {
      expires: Number(params.get('expires')),
      secure: params.get('secure') ?? '',
    }
  );
  params.delete('expires');
  params.delete('secure');

  return getSignedTileTemplate(`${path}?${params.toString()}`);
}

function getTarget(url: URL): TileSignatureTarget {
  const dataProductId = url.searchParams.get('dataProductId');
  if (dataProductId) return { kind: 'dataProduct', id: dataProductId };

  const filter = url.searchParams.get('filter');
  const layerId = filter?.match(/^layer_id='(.+)'$/)?.[1];
  if (layerId) return { kind: 'vectorLayer', id: layerId };

  throw new Error(`No data product or vector layer in ${url.pathname}`);
}

async function fetchSigned(
  url: string,
  signature: TileSignature,
  requestParameters: RequestParameters,
  abortController: AbortController
): Promise<Response> {
  const init: RequestInit = {
    cache: requestParameters.cache,
    credentials: requestParameters.credentials,
    headers: requestParameters.headers,
    signal: abortController.signal,
  };

  if (!signInQuery) {
    // In headers, the tile's URL stays the same when its signature is
    // renewed, so the browser can reuse the copy it already has
    const response = await fetch(url, {
      ...init,
      headers: {
        ...requestParameters.headers,
        'X-Tile-Expires': String(signature.expires),
        'X-Tile-Signature': signature.secure,
      },
    });
    if (response.status !== 400) return response;
    signInQuery = true;
  }
  // Appended last, after every parameter Varnish keeps in its cache key
  return fetch(
    `${url}&expires=${signature.expires}&secure=${signature.secure}`,
    init
  );
}

const loadSignedTile: AddProtocolAction = async (
  requestParameters,
  abortController
) => {
  const url = `${window.location.origin}/${requestParameters.url.slice(
    `${SIGNED_TILE_PROTOCOL}://`.length
  )}`;
  const target = getTarget(new URL(url));

  const signature = await getTileSignature(target);
  if (!signature) {
    throw new maplibregl.AJAXError(403, 'Forbidden', url, new Blob());
  }
  let response = await fetchSigned(
    url,
    signature,
    requestParameters,
    abortController
  );

  if (response.status === 403) {
    const renewed = await getTileSignatureNewerThan(target, signature);
    if (renewed) {
      response = await fetchSigned(
        url,
        renewed,
        requestParameters,
        abortController
      );
      // A fresh signature was refused too, so renewing again will not help
      if (response.status === 403) pauseRenewals(target);
    }
  }

  if (!response.ok) {
    // MapLibre treats a 404 as "no tile here" only when the error has a status
    throw new maplibregl.AJAXError(
      response.status,
      response.statusText,
      url,
      await response.blob()
    );
  }
  return {
    data: await response.arrayBuffer(),
    cacheControl: response.headers.get('Cache-Control'),
    expires: response.headers.get('Expires'),
  };
};

maplibregl.addProtocol(SIGNED_TILE_PROTOCOL, loadSignedTile);
