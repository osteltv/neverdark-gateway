'use strict';

// Keep explicitly managed channels. Never send a private feed token to a packaged default.
function distribution(url) {
  if (!/^https:\/\/d[a-z0-9]+\.cloudfront\.net\/windows\/update-manifest\.json$/.test(url))
    throw new Error('Invalid update distribution');
  return url;
}
function channelEnvironment(env, readDefault) {
  if (env.NDG_UPDATE_FEED_URL || env.NDG_UPDATE_FEED_TOKEN) return {};
  const url = readDefault() || 'https://d239z3v0ovmj0k.cloudfront.net/windows/update-manifest.json';
  return { NDG_UPDATE_FEED_URL: distribution(url) };
}
module.exports = { distribution, channelEnvironment };
