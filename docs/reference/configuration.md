# Configuration

D2S uses environment files to configure its services. This document describes all available environment variables organized by file.

## `.env`

| Variable | Description |
|----------|-------------|
| `EXTERNAL_STORAGE` | Location where raw image zips and metadata will be sent for image processing jobs. It could be a mapped network drive or any other directory on the host machine. This **should be left empty** unless you have set up an image processing backend that works with the D2S image processing Celery task. |
| `TUSD_STORAGE` | Location of Docker managed volume or mapped host directory that stores user uploaded datasets. |
| `TILE_SIGNING_SECRET_KEY` | Secret key used for creating a signed URL that the client can use to access raster tiles and MVT tiles. `python3 -m d2s_admin quickstart init` generates one for quickstart installs. |
| `PGADMIN_DEFAULT_PASSWORD` | Password for the pgAdmin login in the development stack (`docker-compose.example.yml`), available at `http://localhost:5050`. Defaults to `admin` when empty. |

## `frontend.env`

| Variable | Description |
|----------|-------------|
| `VITE_BREEDBASE_OAUTH_HOSTS` | BreedBase OAuth hosts as JSON (optional). Maps hostnames to their authorize URLs, e.g., `{"wheatcap.triticeaetoolbox.org":{"authorizeUrl":"https://wheatcap.triticeaetoolbox.org/brapi/authorize"}}`. Leave empty to disable BreedBase OAuth. |
| `VITE_MAPBOX_ACCESS_TOKEN` | Mapbox access token for satellite imagery (optional). |
| `VITE_MAPTILER_API_KEY` | Maptiler API key for OSM labels (optional). |
| `VITE_META_DESCRIPTION` | Description for search results (optional). |
| `VITE_META_OG_DESCRIPTION` | Description for social media shares (optional). |
| `VITE_META_OG_IMAGE` | Full URL of the preview image for social media shares (optional). |
| `VITE_META_OG_TITLE` | Title for social media shares (optional). |
| `VITE_META_OG_TYPE` | Content type for social media shares, e.g., `website` (optional). |
| `VITE_SHOW_CONTACT_FORM` | `1` shows "Contact Us" in the menu, `0` hides it (optional). Sending a message needs `MAIL_ENABLED=1` in `backend.env`. |
| `VITE_STAC_ENABLED` | `true` turns on the STAC publishing pages, `false` turns them off (optional). Pair `true` with `ENABLE_STAC=true` in `backend.env`. |
| `VITE_TITLE` | Page title (optional). |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key for bot protection on registration (optional). Leave empty to disable. Must be paired with `TURNSTILE_SECRET_KEY` in `backend.env`. |

The frontend container reads these when it starts. `VITE_STAC_ENABLED`, `VITE_SHOW_CONTACT_FORM`, `VITE_TITLE`, and the `VITE_META_` settings are also compiled into the frontend when it is built, from `frontend/.env` below. A value set here replaces the compiled one; an empty or missing one keeps it. The published `gdslab/d2s-app` image is compiled from `frontend/.env.example`, with STAC and the contact form off.

## `backend.env`

You must provide a value for `SECRET_KEY` in your `backend.env` file. Use a cryptographically secure random string of at least 32 characters.

| Variable | Description |
|----------|-------------|
| `API_PROJECT_NAME` | Name that will appear in the FastAPI docs. |
| `API_DOMAIN` | Domain used for accessing the application (e.g., `http://localhost` or `https://customdomain`). |
| `AWS_S3_BUCKET_NAME` | S3 bucket name for STAC asset storage (optional). When set, data products and raw data are uploaded to S3 during STAC publishing and the S3 URLs are used as asset hrefs in published items. Leave empty to use local server URLs. |
| `AWS_S3_REGION` | AWS region for the S3 bucket (e.g., `us-east-1`). Defaults to `us-east-1` when unset. |
| `AWS_ACCESS_KEY_ID` | AWS access key ID for the S3 bucket (optional). Leave empty to fall back to the boto3 default credential chain (e.g., IAM role). |
| `AWS_SECRET_ACCESS_KEY` | AWS secret access key for the S3 bucket (optional). Pair with `AWS_ACCESS_KEY_ID`. |
| `BACKEND_CORS_ORIGINS` | Comma-separated list of browser origins allowed to make credentialed (cookie-bearing) cross-origin requests (e.g., `https://partner.app,https://viewer.partner.app`). When set, those origins may authenticate and call any method; when empty, the API falls back to allowing only anonymous `GET` requests from any origin. Required for partner web apps that log in cross-origin. |
| `CELERY_BROKER_URL` | Address for local redis service. |
| `CELERY_RESULT_BACKEND` | Address for local redis service. |
| `BREEDBASE_ALLOWED_HOSTS` | Comma-separated list of allowed BreedBase hostnames for the BrAPI proxy (optional). When empty, any public host with a `/brapi/` path is allowed. Set to restrict which servers the proxy can reach. |
| `ENABLE_BREEDBASE` | Enable/disable Breedbase connection endpoints (`true`/`false`). |
| `ENABLE_CAMPAIGNS` | Enable/disable campaign management endpoints (`true`/`false`). |
| `ENABLE_IFORESTER` | Enable/disable iForester integration endpoints (`true`/`false`). |
| `ENABLE_STAC` | Enable/disable STAC (SpatioTemporal Asset Catalog) endpoints (`true`/`false`). |
| `ENABLE_OPENTELEMETRY` | Enable/disable OpenTelemetry. Must also uncomment the `otel-collector` container and toggle the `backend` and `titiler` OpenTelemetry related environment settings in the docker compose config. Disabled by default. |
| `EXTENSIONS` | Can be used to enable extensions. Should be left blank typically. |
| `EXTERNAL_STORAGE` | Internal mount point for external storage. Should be blank unless you have a binding mount for external storage. |
| `EXTERNAL_VIEWER_URL` | Web application for displaying published STAC Items (optional). |
| `MAIL_ENABLED` | Enable SMTP email by changing value from `0` to `1`. |
| `MAIL_SERVER` | SMTP server address. |
| `MAIL_USERNAME` | Username for SMTP server. |
| `MAIL_PASSWORD` | Password for SMTP server. |
| `MAIL_FROM` | Sender email address. |
| `MAIL_FROM_NAME` | Name of sender. |
| `MAIL_ADMINS` | List of emails that should receive admin mail separated by commas. |
| `MAIL_CONTACT_RECIPIENTS` | List of emails (comma-separated) CC'd on contact form submissions. When set, the submitting user receives a confirmation and these recipients are CC'd. Falls back to `MAIL_FROM` if empty. |
| `MAIL_PORT` | SMTP server port. |
| `MAPBOX_ACCESS_TOKEN` | Mapbox access token for satellite imagery (optional). |
| `POINT_LIMIT` | Total number of points to be used when generating point cloud preview images. |
| `RABBITMQ_HOST` | RabbitMQ hostname. Leave blank. |
| `RABBITMQ_USERNAME` | RabbitMQ username. Leave blank. |
| `RABBITMQ_PASSWORD` | RabbitMQ password. Leave blank. |
| `SECRET_KEY` | Secret key for signing and verifying JWT tokens. |
| `STAC_API_KEY` | Secret key that can be used for verification by STAC API. |
| `STAC_API_URL` | URL for a STAC API. |
| `STAC_API_TEST_URL` | URL for a STAC API that can be used for testing. |
| `STAC_BROWSER_URL` | URL for STAC Browser site connected to the STAC API. |
| `TITILER_URL` | Base URL for the TiTiler service probed on startup to verify a supported version is running. Defaults to `http://titiler:8888`, matching the `titiler` service in the Docker Compose config. |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile secret key for bot protection on registration (optional). Leave empty to disable. |
| `HTTP_COOKIE_SECURE` | Set to `1` to only send cookies over HTTPS, `0` to allow HTTP. |
| `LIMIT_MAX_REQUESTS` | Maximum number of requests a worker will handle before being restarted. |
| `UVICORN_WORKERS` | Number of uvicorn workers. |

## `db.env`

`POSTGRES_PASSWORD` should be assigned a secure password. The other environment variables can be left on the default values. `POSTGRES_HOST` should always be set to `db` unless the database service name is changed from `db` to another name in `docker-compose.yml`.

If you change `POSTGRES_USER` or `POSTGRES_HOST`, you must also update these environment variables with the new values under the `db` service in `docker-compose.yml`.

## `frontend/.env`

These settings are compiled into the frontend when its image is built. Those that `frontend.env` also lists are defaults that a value there replaces when the container starts.

| Variable | Description |
|----------|-------------|
| `VITE_API_V1_STR` | Path for API endpoints. Do not change from default value unless the path has been changed in the backend. |
| `VITE_BRAND_FULL` | Full name of application. |
| `VITE_BRAND_SHORT` | Abbreviated name of application. |
| `VITE_BRAND_SLOGAN` | Slogan that appears on landing page. |
| `VITE_TITLE` | Page title. |
| `VITE_META_DESCRIPTION` | Description for search results and browser tabs. |
| `VITE_META_OG_TITLE` | Title for social media shares. |
| `VITE_META_OG_DESCRIPTION` | Description for social media shares. |
| `VITE_META_OG_TYPE` | Content type (e.g., `website`, `article`). |
| `VITE_SHOW_CONTACT_FORM` | Boolean (`0` or `1`) to indicate if Contact Form link should be shown (requires email service). |

## `frontend/.env.development`

| Variable | Description |
|----------|-------------|
| `VITE_META_OG_IMAGE` | Preview image URL for social media shares. |
| `VITE_META_OG_URL` | Hostname for site. |
