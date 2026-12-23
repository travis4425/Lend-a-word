import { gemini } from '../interpret/gemini.js';
import { rules } from '../interpret/rules.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const { GEMINI_API_KEY: apiKey, GEMINI_MODEL: model } = config;
const interpreter = apiKey && model ? gemini({ apiKey, model }) : rules;

createApp({ config, interpreter }).listen(config.PORT, () => {
  console.log(`Listening on http://localhost:${config.PORT}`);
  console.log(`Simulator ${config.SIMULATOR}, reading speech with ${interpreter === rules ? 'rules' : model}`);
});
