'use strict';
const fs = require('node:fs');
const path = require('node:path');
function loadConfig(env = process.env) {
  let local = {};
  const filename = path.join(__dirname, 'config.local.json');
  if (fs.existsSync(filename)) local = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const value = (envName, key, fallback) => env[envName] ?? local[key] ?? fallback;
  const boolean = (v) => v === true || v === 'true';
  const result = {
    provider: value('BIN_PROVIDER', 'provider', 'demo'),
    propertyId: value('WHENISBINS_PROPERTY_ID', 'propertyId', ''),
    apiToken: value('WHENISBINS_API_TOKEN', 'apiToken', ''),
    skillId: value('ALEXA_SKILL_ID', 'skillId', ''),
    reminderTime: value('BIN_REMINDER_TIME', 'reminderTime', '19:00'),
    gardenWasteSubscribed: boolean(value('GARDEN_WASTE_SUBSCRIBED', 'gardenWasteSubscribed', false)),
    enableTestReminder: boolean(value('ENABLE_TEST_REMINDER', 'enableTestReminder', true))
  };
  if (!['demo','whenisbins'].includes(result.provider)) throw Error('Invalid provider');
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(result.reminderTime)) throw Error('Invalid reminder time');
  if (result.provider === 'whenisbins' && (!result.propertyId || !result.skillId)) throw Error('Live mode requires property and skill IDs');
  return result;
}
module.exports = { loadConfig };
