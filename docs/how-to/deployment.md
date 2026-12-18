# Deploy to Production

This guide covers deploying D2S to a production environment.

!!! warning "Work in progress"
    This guide is under development. For now, refer to the [Local Development Setup](local-development.md) guide as a starting point and adjust for your production environment.

## Overview

A production deployment of D2S involves:

1. Configuring environment variables with production-appropriate values (secure secrets, HTTPS domain, SMTP settings).
2. Building Docker images from the source or using prebuilt images.
3. Running the containers behind a reverse proxy with TLS.
4. Setting up persistent storage volumes for uploaded data.

When building from source, build with `docker compose build --pull`. The backend
image builds on `gdslab/d2s-geo-base:latest`, whose tag is mutable, so without
`--pull` a stale local copy of the geospatial stack is used silently. See
[Backend dependencies](local-development.md#backend-dependencies).

## Key configuration changes for production

- Set `HTTP_COOKIE_SECURE=1` in `backend.env` to enforce HTTPS-only cookies.
- Set `API_DOMAIN` to your production domain (e.g., `https://d2s.example.org`).
- Use a strong, unique value for `SECRET_KEY`.
- Configure SMTP settings (`MAIL_ENABLED=1`, `MAIL_SERVER`, etc.) for transactional email.
- Set `TILE_SIGNING_SECRET_KEY` to a secure random string.
- Adjust `UVICORN_WORKERS` and `LIMIT_MAX_REQUESTS` for your expected load.

## Serve over HTTP/2 with compression

The nginx on the host that terminates TLS decides the protocol browsers use and
whether most responses are compressed. The app stack behind it needs no change
for either.

**HTTP/2.** Over HTTP/1.1 a browser opens at most six connections to the site,
so the tiles of a map view queue behind one another and behind API calls and
thumbnails. HTTP/2 carries all of them over one connection. It needs nginx
built with the HTTP/2 module, which `nginx -V` lists as
`--with-http_v2_module`. The nginx.org packages include it; a build from source
leaves it out unless configured with that option. On nginx 1.25.1 or later,
turn it on in the server block that listens on port 443:

```nginx
server {
    listen 443 ssl;
    http2 on;
    # ...certificates, server_name, and the proxy_pass to the app stack...
}
```

Older nginx takes `http2` as a parameter of `listen` instead
(`listen 443 ssl http2;`), a form newer releases deprecate. To check the
result, run the following; it prints `2`. With `--http2`, a curl that cannot
speak HTTP/2 itself stops with an error instead of printing `1.1`.

```bash
curl -sS --http2 -o /dev/null -w '%{http_version}\n' https://d2s.example.org/
```

**Compression.** API responses and vector tiles leave the app stack
uncompressed. Neither the backend nor the `proxy` container compresses, and
Varnish removes `Accept-Encoding` before its cache, so it decompresses vector
tiles on delivery. A data product record from the API, for example, shrinks
from 2.5 KB to 0.9 KB with gzip. Add this to the same server block, or to the
`http` block:

```nginx
gzip            on;
gzip_vary       on;
gzip_proxied    any;
gzip_comp_level 5;
gzip_types      application/json application/geo+json
                application/vnd.mapbox-vector-tile
                application/javascript text/css image/svg+xml;
```

- nginx leaves a response that is already compressed alone, so listing the
  app's JavaScript and CSS is safe whether or not the `frontend` container
  compresses them itself.
- `gzip_proxied any` keeps compression on for clients behind a proxy that adds
  a `Via` header. nginx's default turns it off for them.
- Keep GeoTIFFs, point clouds, and images out of `gzip_types`. They are
  compressed already, and nginx does not answer Range requests for a response
  it compresses, which the point cloud viewers and resumed downloads rely on.

## Sizing TiTiler

TiTiler reads COGs straight from the shared `user-data` volume, so the HTTP
range-request tuning in TiTiler's own documentation does not apply. The image
honors only `HOST`, `PORT`, and `WEB_CONCURRENCY`; every other gunicorn option
is passed through `GUNICORN_CMD_ARGS`.

- Run one worker per CPU given to the container and set the `cpus` limit to
  match. The example ships two workers on two CPUs.
- `GDAL_CACHEMAX` is megabytes per worker process. Budget the container memory
  limit at roughly `workers x (GDAL_CACHEMAX + 1 GB)`; the example's 4 GB limit
  covers two workers at 512 MB.
- Tile requests are not logged by default. Add `--access-logfile -` to
  `GUNICORN_CMD_ARGS` to log each one, or set `TITILER_API_DEBUG=True` for
  per-request logging with query parameters and a `Server-Timing` header.

## Upgrading

`docker-compose.prod.yml` is not tracked in git, so image tags in your deployment
copy do not change when you pull a release. Compare it against
`docker-compose.prod.example.yml` after each upgrade.

D2S requires **TiTiler 2.0 or later**. Set the `titiler` image tag to `2.2.1` in
your `docker-compose.prod.yml`:

```yaml
  titiler:
    image: ghcr.io/developmentseed/titiler:2.2.1
```

Raster tiles fail with HTTP 422 on TiTiler 1.x, because the tile URL format
changed in TiTiler 2.0. The backend logs the detected version on startup and
reports it at `/api/v1/health`, so check there if tiles stop rendering after an
upgrade. Roll out the backend, frontend, and titiler containers together.

Expect a brief load increase on TiTiler right after the upgrade: the tile URLs
changed, so Varnish starts with a cold cache and regenerates tiles on demand.

### Tile signature format

The raster tile signature covers the COG path in addition to the data product
ID. The signing code in the backend and the verification rules in
`varnish/default.vcl` have to agree, and the VCL is baked into the varnish
image, so rebuild and restart the two together:

```bash
docker compose build varnish && docker compose up -d varnish backend
```

Quickstart deployments use the prebuilt `gdslab/d2s-varnish` image and need a
release that includes the matching VCL. A backend paired with an older varnish
returns HTTP 403 `Invalid signature` on every raster tile.

Varnish also accepts the signature in the `X-Tile-Expires` and
`X-Tile-Signature` request headers, which the web map sends so that a tile's
URL does not change when its signature is renewed. A varnish image from before
the headers were added answers those requests with HTTP 400, and the web map
then switches to the query string. Tiles keep loading if that image checks the
same signature format as the backend (see above), but browsers cannot reuse
tiles until varnish is updated.

Varnish marks tile responses `Cache-Control: private, max-age=3600`, so only
the browser that loaded a tile may keep it. Do not configure a proxy or CDN in
front of D2S to cache `/cog` or `/mvt` responses in spite of that header: the
URLs the web map requests carry no signature, so a shared cache would serve a
private tile to anyone who asks for its URL.

### Upgrading from v1.1.0

v2.0.0 contains everything merged since the `v1.1.0` tag. The steps below also
apply if you run a build of `main`, or the `gdslab/d2s-*:latest` images, from
before v2.0.0. Skipping any of the first three leaves the backend unable to
start or the map without raster tiles.

#### Deployment steps

Update your checkout to the code you are upgrading to before you start. Step 3
builds whatever is checked out.

The commands are written as plain `docker compose`. On a host that selects its
compose file explicitly, add that to each one, for example
`docker compose -f docker-compose.prod.yml build --pull`.

1. **Replace placeholder secrets.** The backend and celery containers exit at
   startup while `SECRET_KEY` in `backend.env` or `TILE_SIGNING_SECRET_KEY` in
   `.env` starts with `CHANGEME`. Generate each value with
   `openssl rand -hex 32`. A new `SECRET_KEY` logs out existing sessions.
   Leave `db.env` alone: a new database password would no longer match the
   existing database.
2. **Move TiTiler to 2.2.1**, as described under [Upgrading](#upgrading), and
   replace the `titiler` `environment` block in your compose file with the one
   in `docker-compose.prod.example.yml`. Several of the old settings no longer
   exist, and `GDAL_CACHEMAX` is now megabytes per worker rather than a
   percentage.
3. **Rebuild every image in one pass with `docker compose build --pull`**, and
   do not restart anything until step 5. The tile signature check is baked into
   the varnish image and has to match the backend running beside it (see
   [Tile signature format](#tile-signature-format)). A new varnish beside an
   old backend, or the reverse, returns HTTP 403 on every raster tile. The
   backend image now installs its dependencies with uv on top of
   `gdslab/d2s-geo-base`. The conda `environment.yml` and lock file are gone.
   For any D2S service your compose file pulls as a prebuilt image instead,
   move its pinned tag to the new release and run
   `docker compose pull --ignore-buildable` as well, which leaves the images
   you build alone. Built or pulled, every D2S image has to be the new one
   before step 5.
4. **Bring two smaller settings in line with the example compose file.** Remove
   the published `7800:7800` port from `pg_tileserv`, which let clients reach
   it without a tile signature. Add `X-Annotation-ID X-Data-Product-ID` to the
   tusd `-hooks-http-forward-headers` list, which annotation attachment uploads
   need.
5. **Start the stack.** The backend applies the eleven new database migrations
   on startup. None of them drops or renames an existing table or column.
6. **Run the file size backfill once.** Until you do, data uploaded before the
   upgrade counts as zero on the admin storage pages. See
   [Backfill File Sizes](backfill-file-sizes.md).

**Frontend settings in `frontend.env`.** The STAC pages, the "Contact Us" link,
the page title, and the link-preview tags were fixed when the frontend image
was built. They can now also be set in `frontend.env`, and a value there wins
when the container starts. Check two things:

- If your compose file or `frontend.env` sets `VITE_STAC_ENABLED` to a value
  other than the build argument, the frontend now follows the environment.
- The published `gdslab/d2s-app` image is built with STAC and the contact form
  off. A deployment that runs it and uses them sets `VITE_STAC_ENABLED=true`
  and `VITE_SHOW_CONTACT_FORM=1` in `frontend.env`, along with any of the
  other settings listed in [Configuration](../reference/configuration.md#frontendenv).

**Quickstart deployments** run prebuilt images from the tracked
`docker-compose.quickstart.yml`, so there is nothing to build and steps 2 to 4
arrive with the files and images you pull. In step 1, set only `SECRET_KEY`.
If you set `D2S_VERSION`, for example to `edge`, remove it from both your shell
and `.env` first: it overrides the images the release names. Then check out the
release, pull the images, and start the stack:

```bash
git fetch --tags
git checkout v2.0.0
docker compose -f docker-compose.quickstart.yml pull
python3 -m d2s_admin quickstart up
```

The tag's `docker-compose.quickstart.yml` names the v2.0.0 images, while
`git pull` would follow `main`, which can hold changes merged after the release.
`quickstart up` does not pull, so without the `pull` command the old images keep
running. Finish with step 6, adding `-f docker-compose.quickstart.yml` to
the `docker compose` commands in that guide.

Up to v2.1.0, the quickstart file sets its own tile signing key, and it is the
same in every installation. Keep such a quickstart stack on the local machine,
where that file binds it. Later versions generate a key per installation: after
checking one out, run `python3 -m d2s_admin quickstart init` once before
`quickstart up`. It writes a new random key to `.env`, adding it to an existing
`.env` if needed, and leaves the other environment files alone.

#### API changes

These matter only if you have scripts or applications that call the API. API
keys issued before the upgrade keep working, with all four scopes.

| On v1.1.0 | Now |
|-----------|-----|
| `GET /api/v1/auth/remove-access-token` logs out | `POST` only. `GET` returns HTTP 405. |
| `GET /api/v1/auth/request-api-key` and `GET /api/v1/auth/revoke-api-key` | Removed. Manage keys with `GET`, `POST`, `PATCH`, and `DELETE` on `/api/v1/api-keys`. `POST` takes a JSON body with at least one entry in `scopes`, and a user can hold five active keys. |
| Metashape requests to `.../raw_data/{id}/process` | `buildDepthFilterMode` is required: `no_filtering`, `mild_filtering`, `moderate_filtering`, or `aggressive_filtering`. |
| `.../raw_data/{id}/check_progress/{job_id}` returns HTTP 500 once the job has failed | Returns HTTP 200 with `"status": "FAILED"`. Stop polling on the `status` field. |
| Raster tile URLs end in `{z}/{x}/{y}@{scale}x` | The size is the `tilesize` query parameter, and the `url` parameter must be percent-encoded because it is part of the signature. See [Tile Serving](../explanation/tile-serving.md). |
| `DELETE .../raw_data/{id}` succeeds in a project published to a STAC catalog | Returns HTTP 403, as deleting the project, a flight, or a data product already did. |
| Email confirmation and password reset links stay valid for 60 days, and account approval links for 1440 days | 60 minutes and 24 hours, which is what was intended. |
