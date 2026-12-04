/**
 * DHYANESH PORTFOLIO — CONTENT STORE
 * Reads the structured content files that sit outside the UI modules:
 * skills taxonomy, engineering timeline and homepage curation.
 * Small, cached, and independent of the project archive store.
 */

const ContentStore = (function () {
  'use strict';

  const cache = {};
  const cacheDuration = 5 * 60 * 1000;

  async function get(name) {
    const cached = cache[name];
    if (cached && Date.now() - cached.loadedAt < cacheDuration) {
      return cached.data;
    }

    const response = await fetch('./data/' + name + '.json', { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error('Unable to load data/' + name + '.json (HTTP ' + response.status + ')');
    }

    const data = await response.json();
    cache[name] = { data: data, loadedAt: Date.now() };
    return data;
  }

  return {
    getSkills: function () { return get('skills'); },
    getTimeline: function () { return get('timeline'); },
    getHome: function () { return get('home'); },
  };
})();
