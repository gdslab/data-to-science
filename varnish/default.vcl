vcl 4.1;

import std;
import digest;

backend pg_tileserv {
    .host = "pg_tileserv";
    .port = "7800";
    .max_connections = 100;
    .probe = {
        .request = 
            "GET /health HTTP/1.1"
            "Host: pg_tileserv"
            "Connection: close"
            "User-Agent: Varnish Health Probe";
        .interval  = 10s;
        .timeout   = 5s;
        .window    = 5;
        .threshold = 3;
    }
}

backend titiler {
    .host = "titiler";
    .port = "8888";
    .max_connections = 100;
    .probe = {
        .request =
            "GET /healthz HTTP/1.1"
            "Host: titiler"
            "Connection: close"
            "User-Agent: Varnish Health Probe";
        .interval  = 10s;
        .timeout   = 5s;
        .window    = 5;
        .threshold = 3;
    }
    .connect_timeout        = 5s;
    .first_byte_timeout     = 90s;
    .between_bytes_timeout  = 2s;
}

# only allow purge from local server
acl purge {
    "localhost";
    "127.0.0.1";
    "::1";
}

sub vcl_recv {
    # The signature comes in the query string (API clients) or in headers (the
    # web map, whose tile URLs then stay the same when a signature is renewed,
    # so browsers can reuse tiles they have). The query string wins. Each
    # branch sets both values or stops, so a client cannot supply them.
    if (req.url ~ "[?&](expires|secure)=") {
        # regsub returns the subject unchanged when it does not match, so test
        # the URL rather than the result
        if (req.url !~ "[?&]expires=[^&]+" || req.url !~ "[?&]secure=[^&]+") {
            return (synth(400, "Missing required parameters"));
        }
        set req.http.expires = regsub(req.url, ".*[?&]expires=([^&]+).*", "\1");
        set req.http.secure = regsub(req.url, ".*[?&]secure=([^&]+).*", "\1");
    } elsif (req.http.X-Tile-Expires && req.http.X-Tile-Signature) {
        set req.http.expires = req.http.X-Tile-Expires;
        set req.http.secure = req.http.X-Tile-Signature;
    } else {
        return (synth(400, "Missing required parameters"));
    }
    unset req.http.X-Tile-Expires;
    unset req.http.X-Tile-Signature;

    # Check if the request has expired
    if (std.integer(req.http.expires, 0) < std.time2integer(now, 0)) {
        return (synth(403, "URL expired"));
    }

    if (req.url ~ "^/cog/") {
        # TiTiler backend
        if (req.url !~ "[?&]dataProductId=[^&]+" || req.url !~ "[?&]url=[^&]+") {
            return (synth(400, "Missing required parameters"));
        }
        # A repeated parameter would let the signed value differ from the one
        # titiler reads
        if (req.url ~ "[?&]dataProductId=.*[?&]dataProductId=" ||
            req.url ~ "[?&]url=.*[?&]url=") {
            return (synth(400, "Duplicate parameters"));
        }
        # titiler decodes parameter names; the duplicate check does not
        if (req.url ~ "[?&][^=&]*%[^=&]*=") {
            return (synth(400, "Invalid parameters"));
        }
        set req.http.dataProductId = regsub(req.url, ".*[?&]dataProductId=([^&]+).*", "\1");
        set req.http.cogurl = regsub(req.url, ".*[?&]url=([^&]+).*", "\1");
        # The payload has no delimiters; a fixed-length ID keeps its digits
        # from moving into expires
        if (req.http.dataProductId !~ "(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$") {
            return (synth(400, "Invalid parameters"));
        }
        # Only rasters on the static mount are ever signed. The value is still
        # percent-encoded here, so "/" appears as "%2F".
        if (req.http.cogurl !~ "(?i)^%2Fstatic%2F") {
            return (synth(403, "Invalid raster path"));
        }
        set req.http.payload = req.http.expires + req.http.dataProductId + req.http.cogurl;
        set req.backend_hint = titiler;
    } else {
        # pg_tilserv backend
        # The path is not signed
        if (req.url !~ "^/public\.vector_layers/[0-9]+/[0-9]+/[0-9]+\.pbf\?") {
            return (synth(403, "Invalid tile path"));
        }
        if (req.url !~ "[?&]filter=[^&]+" || req.url !~ "[?&]limit=[^&]+") {
            return (synth(400, "Missing required parameters"));
        }
        set req.http.filter = regsub(req.url, ".*[?&]filter=([^&]+).*", "\1");
        set req.http.limit = regsub(req.url, ".*[?&]limit=([^&]+).*", "\1");
        # The payload has no delimiters; fixed shapes keep bytes from moving
        # between values
        if (req.http.filter !~ "^layer_id%3D%27[A-Za-z0-9_-]+%27$" ||
            req.http.limit !~ "^-?[0-9]+$") {
            return (synth(400, "Invalid parameters"));
        }
        set req.http.payload = req.http.expires + req.http.filter + req.http.limit;
        set req.backend_hint = pg_tileserv;
    }

    # Compute the expected signature
    set req.http.expected_signature = digest.hmac_sha256(
        digest.base64_decode(std.getenv("TILE_SIGNING_SECRET_KEY")),
        req.http.payload
    );

    # Compare signatures
    if (req.http.secure != req.http.expected_signature) {
        return (synth(403, "Invalid signature"));
    }

    # pg_tileserv parses a query string differently than the checks above, so
    # it is sent only the verified values
    if (req.url !~ "^/cog/") {
        set req.url = regsub(req.url, "\?.*", "") + "?filter=" + req.http.filter + "&limit=" + req.http.limit;
    }

    # Normalize query parameters for caching
    if (req.url ~ "[&?](expires|secure)=[^&]*") {
        # Remove the unwanted parameters (expires, secure)
        set req.url = regsuball(req.url, "[&?](expires|secure)=[^&]*", "");
    }

    # Do not attempt to cache POST requests
    if (req.method == "POST") {
        return (pass);
    }

    # Unset authorization related headers
    unset req.http.secure;
    unset req.http.expires;
    unset req.http.payload;
    unset req.http.expected_signature;
    unset req.http.dataProductId;
    unset req.http.cogurl;
    unset req.http.filter;
    unset req.http.limit;

    # Unset user/browser-specific headers
    unset req.http.User-Agent;
    unset req.http.Accept-Encoding;
    unset req.http.Accept-Language;
    unset req.http.Accept;
    unset req.http.Cookie;
    unset req.http.Referer;
    unset req.http.Sec-Fetch-Site;
    unset req.http.Sec-Fetch-Dest;
    unset req.http.Sec-Fetch-Mode;
    unset req.http.Sec-Fetch-User;
    unset req.http.Priority;

    # Only allow PURGE from local server
    if (req.method == "PURGE") {
        if (!client.ip ~ purge) {
            return (synth(405, client.ip + " is not allowed to send PURGE requests."));
        }
        return (purge);
    }

    # Limit HTTP methods to GET, HEAD, and POST
    if (req.method != "GET" && req.method != "HEAD" && req.method != "POST") {
        return (synth(405, "Method Not Allowed"));
    }

    # Set X-Forwarded-Proto header
    if (!req.http.X-Forwarded-Proto) {
        if (std.port(server.ip) == 443 || std.port(server.ip) == 8443) {
            set req.http.X-Forwarded-Proto = "https";
        } else {
            set req.http.X-Forwarded-Proto = "http";
        }
    }

    # Enable grace period for cache revalidation
    if (std.healthy(req.backend_hint)) {
        set req.grace = 10s;
    }

    return (hash);
}

sub vcl_synth {
    # The web map asks for the same tile URL again with a new signature, so a
    # browser must not keep a refusal
    set resp.http.Cache-Control = "no-store";

    if (resp.status == 405) {
        set resp.http.Allow = "GET, HEAD, POST";
        set resp.body = "Method not allowed";
        return (deliver);
    }
}

sub vcl_hash {
    # Use protocol in cache key
    hash_data(req.http.X-Forwarded-Proto);

    # Use normalized URL without excluded parameters
    hash_data(req.url);

    # Optionally include the Host header
    if (req.http.Host) {
        hash_data(req.http.Host);
    }
}

sub vcl_backend_response {
    # Never cache error responses; a transient backend failure (e.g. a tile
    # requested before its layer exists) must not be served for a day
    if (beresp.status < 200 || beresp.status >= 300) {
        set beresp.ttl = 10s;
        set beresp.uncacheable = true;
        return (deliver);
    }

    # Set TTL and grace period
    set beresp.ttl = 1d;
    set beresp.grace = 6h;
}

sub vcl_deliver {
    # A tile URL without its signature is the same for every user, so only the
    # browser that was allowed to load a tile may keep it: a shared cache would
    # serve it to anyone. Errors are not kept (titiler marks a 404 cacheable
    # for an hour).
    if (req.method == "GET" && resp.status >= 200 && resp.status < 300) {
        set resp.http.Cache-Control = "private, max-age=3600";
    } else {
        set resp.http.Cache-Control = "no-store";
    }
    # The hour starts at delivery: a cached tile keeps the Date it was fetched
    # with, which with Age would count its time in Varnish against the hour
    set resp.http.Date = now;
    unset resp.http.Age;
    unset resp.http.Expires;
}
