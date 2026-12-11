import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'EDU-helper (STANKIN)',
    description: 'AI-помощник для образовательной среды edu.stankin.ru (Chrome & Firefox)',
    version: '0.4.0',
    permissions: ['storage', 'activeTab'],
    host_permissions: [
      '<all_urls>',
      'https://edu.stankin.ru/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.openai.com/*',
      'https://openrouter.ai/*',
      'https://api.groq.com/*',
      'https://api.anthropic.com/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'edu-helper@stankin.local',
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
