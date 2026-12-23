import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'EDU-helper (STANKIN)',
    description: 'AI-помощник для образовательной среды edu.stankin.ru (Chrome & Firefox)',
    permissions: ['storage', 'activeTab'],
    // <all_urls> is required because users may point OpenAI-compatible or
    // OpenCode providers at arbitrary self-hosted servers or tunnel domains.
    host_permissions: ['<all_urls>'],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'edu-helper@stankin.dev',
              data_collection_permissions: {
                required: ['websiteContent'],
              },
            } as {
              id?: string;
              data_collection_permissions?: {
                required?: string[];
                optional?: string[];
              };
            },
          },
        }
      : {}),
  }),
});
