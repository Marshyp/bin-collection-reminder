'use strict';
const {parseConfig}=require('./settings');
const fs = require('node:fs');
const path = require('node:path');
function loadConfig(env = process.env) {
  let local = {};
  const filename = path.join(__dirname, 'config.local.json');
  if (fs.existsSync(filename)) local = JSON.parse(fs.readFileSync(filename, 'utf8'));
  return parseConfig(env,local);
}
module.exports = { loadConfig };
