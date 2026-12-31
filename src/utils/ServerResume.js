// Mirrors resume positions to the backend for logged-in users, so a place left on one
// device can be picked up on another. Anonymous users stay on localStorage alone
// (ResumePositions.js), exactly as before.
//
// The backend keys positions by account (the playstate table) and authenticates with the
// same session token the feed and subscriptions already send in the Authorization header.
// (rev2: rebuilt so the precache manifest moves after the entrypoint API-rewrite fix)
import { authApiUrl, getAuthToken } from "../composables/useApi.js";

// The player saves every 3 s; the server only needs every so often, and every save
// should not become a request
const MIN_PUSH_INTERVAL_MS = 10_000;

// Resume reads happen before the first seek, so give up quickly and fall back to local
const FETCH_TIMEOUT_MS = 5_000;

const lastPushAt = new Map(); // videoId -> when it was last reported

function authHeaders() {
    const token = getAuthToken();
    return token ? { Authorization: token } : null;
}

function send(videoId, position, headers) {
    // Fire and forget: localStorage already has the position, and the next save retries
    fetch(authApiUrl() + "/watchPosition", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ videoId, position }),
    }).catch(() => {});
}

/**
 * Reports a position to the server, rate-limited per video unless `force`
 * (pause, leaving the page and first sync are worth going through).
 */
export function pushWatchPosition(videoId, position, { force = false } = {}) {
    const headers = authHeaders();
    if (!headers) return;

    const now = Date.now();
    if (!force && now - (lastPushAt.get(videoId) || 0) < MIN_PUSH_INTERVAL_MS) return;

    lastPushAt.set(videoId, now);
    send(videoId, Math.floor(position), headers);
}

/** Forgets the server-side position: the video ended, or the place was cleared. */
export function deleteWatchPosition(videoId, { force = false } = {}) {
    const headers = authHeaders();
    if (!headers) return;

    const now = Date.now();
    if (!force && now - (lastPushAt.get(videoId) || 0) < MIN_PUSH_INTERVAL_MS) return;

    lastPushAt.set(videoId, now);
    send(videoId, -1, headers);
}

/**
 * @returns where the account left this video (seconds), or null if the server
 *   does not know, is unreachable, or the user is anonymous
 */
export async function fetchWatchPosition(videoId) {
    const headers = authHeaders();
    if (!headers) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(authApiUrl() + "/getWatchPosition?videoId=" + videoId, {
            headers,
            signal: controller.signal,
            cache: "no-store", // the instance sends API responses cacheable, and a stale position is wrong
        });
        if (!response.ok) return null;
        const data = await response.json();
        return Number.isFinite(data?.position) && data.position > 0 ? Math.floor(data.position) : null;
    } catch {
        return null; // unreachable instance: resume from localStorage
    } finally {
        clearTimeout(timer);
    }
}

/** Forgets every position stored for this account (turning the resume preference off). */
export function clearAllWatchPositions() {
    const headers = authHeaders();
    if (!headers) return;
    lastPushAt.clear();
    fetch(authApiUrl() + "/clearWatchPositions", { method: "POST", headers }).catch(() => {});
}
