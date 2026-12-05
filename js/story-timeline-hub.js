/*
 * blog.html (the story hub) only. Timeline mode lives on the story pages (stories/<id>.html),
 * so opening a timeline story from the hub (a card, an index pin, or an old blog.html#<id> link)
 * goes to its story page instead of showing it inline without the timeline.
 * A timeline story is one whose section has .story-step[data-step-year] (see SPEC.md, "Timeline field").
 * Every other story opens on the hub exactly as before: the original functions are called unchanged.
 * scripts/compile-story-pages.js removes this script from every story page.
 */
(function (root) {
  'use strict';
  if (typeof root.loadStoryById !== 'function' || typeof root.loadStory !== 'function') return;
  if (typeof root.storyIdFromPathname === 'function' && root.storyIdFromPathname(root.location.pathname)) return;

  function isTimelineStory(storyId) {
    if (!/^\d+$/.test(String(storyId))) return false;
    return Boolean(root.document.querySelector(
      'section[data-story-id="' + storyId + '"] .story-step[data-step-year]'));
  }
  function openStoryPage(storyId) {
    root.location.href = root.storyPageUrl(String(storyId));
  }

  var originalLoadStoryById = root.loadStoryById;
  var originalLoadStory = root.loadStory;
  root.loadStoryById = function (storyId) {
    if (isTimelineStory(storyId)) return openStoryPage(storyId);
    return originalLoadStoryById.apply(this, arguments);
  };
  root.loadStory = function (story) {
    if (story && isTimelineStory(story.story_id)) return openStoryPage(story.story_id);
    return originalLoadStory.apply(this, arguments);
  };
})(window);
