/**
 * Deployment settings that can change without rebuilding the frontend.
 *
 * docker-entrypoint.sh writes them into config.json from the container's
 * environment when it starts. A setting left empty there keeps the value the
 * app was built with, so a build from source behaves as it did before.
 */
type RuntimeConfig = {
  stacEnabled: boolean;
  showContactForm: boolean;
};

function fromSettings(
  stac: string | undefined,
  contact: string | undefined
): RuntimeConfig {
  return {
    stacEnabled: stac === 'true',
    showContactForm: contact !== '0',
  };
}

function withBuildDefault(runtime: unknown, built: string | undefined) {
  const value = typeof runtime === 'string' ? runtime.trim() : '';
  return value !== '' ? value : built;
}

let config = fromSettings(
  import.meta.env.VITE_STAC_ENABLED,
  import.meta.env.VITE_SHOW_CONTACT_FORM
);
let loading: Promise<RuntimeConfig> | undefined;

/** Reads config.json once. Resolves with the build's settings if it fails. */
export function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (!loading) {
    loading = fetch('/config.json')
      .then((response) => response.json())
      .then((runtime) => {
        config = fromSettings(
          withBuildDefault(
            runtime.stacEnabled,
            import.meta.env.VITE_STAC_ENABLED
          ),
          withBuildDefault(
            runtime.showContactForm,
            import.meta.env.VITE_SHOW_CONTACT_FORM
          )
        );
        return config;
      })
      .catch((error) => {
        console.error('Failed to load config.json:', error);
        return config;
      });
  }
  return loading;
}

/** The settings in effect: the build's until loadRuntimeConfig resolves. */
export function getRuntimeConfig(): RuntimeConfig {
  return config;
}
