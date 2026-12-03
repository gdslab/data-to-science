#!/bin/bash

# Generate a runtime configuration file with the environment variables
BREEDBASE_OAUTH_HOSTS="${VITE_BREEDBASE_OAUTH_HOSTS:-{\}}"
CONFIG_CONTENT="{\"mapboxAccessToken\": \"${VITE_MAPBOX_ACCESS_TOKEN}\", \"maptilerApiKey\": \"${VITE_MAPTILER_API_KEY}\", \"osmLabelFilter\": \"${VITE_OSM_LABEL_FILTER:-}\", \"turnstileSiteKey\": \"${VITE_TURNSTILE_SITE_KEY:-}\", \"stacBrowserUrl\": \"${VITE_STAC_BROWSER_URL:-}\", \"breedbaseOAuthHosts\": ${BREEDBASE_OAUTH_HOSTS}, \"stacEnabled\": \"${VITE_STAC_ENABLED:-}\", \"showContactForm\": \"${VITE_SHOW_CONTACT_FORM:-}\"}"

# Write to public folder (for development yarn server)
echo "$CONFIG_CONTENT" > /app/public/config.json

# Write to nginx html folder (for production) if it exists
if [ -d "/usr/share/nginx/html" ]; then
    echo "$CONFIG_CONTENT" > /usr/share/nginx/html/config.json
fi

# Link previews and search engines read the page title and meta tags from the
# HTML without running the app, so they cannot come from config.json. The
# production image keeps the page as built; index.html is written from it with
# each tag whose setting is non-empty replaced, so a setting removed from the
# environment returns to its built value on the next start.
PAGE_AS_BUILT=/usr/share/nginx/index.built.html
if [ -f "$PAGE_AS_BUILT" ]; then
    if awk '
        function escape(s) {
            gsub(/&/, "\\&amp;", s)
            gsub(/</, "\\&lt;", s)
            gsub(/>/, "\\&gt;", s)
            gsub(/"/, "\\&quot;", s)
            gsub(/[\r\n]/, " ", s)
            return s
        }
        # On the line holding marker, puts the value of the named setting
        # between before and the next after.
        function fill(marker, before, after, name,    start, rest) {
            if (!index($0, marker) || ENVIRON[name] == "") return
            start = index($0, before) + length(before)
            rest = substr($0, start)
            $0 = substr($0, 1, start - 1) escape(ENVIRON[name]) substr(rest, index(rest, after))
        }
        {
            fill("<title>", "<title>", "</title>", "VITE_TITLE")
            fill("<meta name=\"description\"", "content=\"", "\"", "VITE_META_DESCRIPTION")
            fill("<meta property=\"og:title\"", "content=\"", "\"", "VITE_META_OG_TITLE")
            fill("<meta property=\"og:description\"", "content=\"", "\"", "VITE_META_OG_DESCRIPTION")
            fill("<meta property=\"og:image\"", "content=\"", "\"", "VITE_META_OG_IMAGE")
            fill("<meta property=\"og:type\"", "content=\"", "\"", "VITE_META_OG_TYPE")
            print
        }
    ' "$PAGE_AS_BUILT" > /tmp/index.html; then
        cat /tmp/index.html > /usr/share/nginx/html/index.html
    fi
fi

exec "$@"