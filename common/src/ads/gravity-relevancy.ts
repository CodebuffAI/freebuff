/**
 * The `relevancy` we send Gravity on every ad request.
 *
 * Gravity reads it as a minimum match threshold (0-1), not as a signal from
 * us: an ad scoring below it is not returned. Higher means fewer, closer
 * matches (`@gravity-ai/api` README: "Lower = more ads"; SDK default 0.2).
 *
 * Judge a change by fill and clicks per request, not CTR alone: a higher
 * threshold can lift CTR while serving fewer ads, and a non-released Gravity
 * no-fill falls back only to in-house ads or blank, never paid first-party
 * inventory.
 */
export const GRAVITY_RELEVANCY_THRESHOLD = 0.42
