import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  planRoadRoute,
  calculateRouteProgressPercent,
} from '../src/utils/routeService.js';

const origin = { latitude: 40.7128, longitude: -74.006 };
const destination = { latitude: 40.7812, longitude: -73.9735 };

describe('Task B - OpenRouteService Routing Adapter', () => {
  it('returns live road route geometry, distance, and ETA from OpenRouteService without leaking API key', async () => {
    const fakeKey = 'mock-ors-secret-key';
    const mockGeometry = [
      [-74.006, 40.7128],
      [-73.99, 40.745],
      [-73.9735, 40.7812],
    ];

    let capturedAuthHeader = null;
    const mockFetch = async (_url, init) => {
      capturedAuthHeader = init.headers.Authorization;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              properties: { summary: { distance: 9420, duration: 1140 } },
              geometry: { coordinates: mockGeometry },
            },
          ],
        }),
      };
    };

    const route = await planRoadRoute(origin, destination, 1, {
      apiKey: fakeKey,
      fetchImpl: mockFetch,
    });

    assert.equal(capturedAuthHeader, fakeKey);
    assert.equal(route.provider, 'openrouteservice');
    assert.equal(route.isLiveRoute, true);
    assert.equal(route.fallbackReason, null);
    assert.equal(route.distanceKm, 9.42);
    assert.equal(route.estimatedMinutes, 19);
    assert.deepEqual(route.geometry, mockGeometry);
    assert.equal(route.version, 1);
    assert.ok(!JSON.stringify(route).includes(fakeKey));
  });

  it('returns transparent fallback when API key is missing or coordinates are invalid', async () => {
    const noKey = await planRoadRoute(origin, destination, 1, { apiKey: '' });
    assert.equal(noKey.provider, 'local-road-estimate-fallback');
    assert.equal(noKey.isLiveRoute, false);
    assert.equal(noKey.fallbackReason, 'MISSING_API_KEY');

    const badCoords = await planRoadRoute(
      { latitude: 999, longitude: -74 },
      destination,
      1,
      { apiKey: 'mock-key' }
    );
    assert.equal(badCoords.isLiveRoute, false);
    assert.equal(badCoords.fallbackReason, 'INVALID_COORDINATES');
  });

  it('handles rate limits, API errors, network errors, and timeouts with distinct fallback reasons', async () => {
    const rateLimited = await planRoadRoute(origin, destination, 1, {
      apiKey: 'k',
      fetchImpl: async () => ({ ok: false, status: 429 }),
    });
    assert.equal(rateLimited.isLiveRoute, false);
    assert.equal(rateLimited.fallbackReason, 'RATE_LIMITED');

    const apiError = await planRoadRoute(origin, destination, 1, {
      apiKey: 'k',
      fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    assert.equal(apiError.isLiveRoute, false);
    assert.equal(apiError.fallbackReason, 'API_ERROR');

    const networkError = await planRoadRoute(origin, destination, 1, {
      apiKey: 'k',
      fetchImpl: async () => {
        throw new Error('ECONNRESET');
      },
    });
    assert.equal(networkError.isLiveRoute, false);
    assert.equal(networkError.fallbackReason, 'NETWORK_ERROR');

    const timeoutError = await planRoadRoute(origin, destination, 1, {
      apiKey: 'k',
      timeoutMs: 10,
      fetchImpl: async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
    });
    assert.equal(timeoutError.isLiveRoute, false);
    assert.equal(timeoutError.fallbackReason, 'TIMEOUT');
  });

  it('calculates progress along the original multi-segment road route polyline', () => {
    const originalRoute = {
      version: 1,
      geometry: [
        [-74.0, 40.7],
        [-74.0, 40.75],
        [-74.0, 40.8],
      ],
    };

    assert.equal(
      calculateRouteProgressPercent(originalRoute, { latitude: 40.7, longitude: -74.0 }),
      0
    );
    const mid = calculateRouteProgressPercent(originalRoute, {
      latitude: 40.75,
      longitude: -74.0,
    });
    assert.ok(mid >= 49 && mid <= 51, `Expected ~50%, got ${mid}`);
    assert.equal(
      calculateRouteProgressPercent(originalRoute, { latitude: 40.8, longitude: -74.0 }),
      100
    );
  });
});
