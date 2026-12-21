import { EventEmitter } from 'node:events';
import { env } from '../config/env.js';

const ORS_DIRECTIONS_URL =
  'https://api.openrouteservice.org/v2/directions/driving-car/geojson';

/**
 * Route calculation & live tracking event abstraction.
 * Integrates with OpenRouteService when OPENROUTESERVICE_API_KEY is configured,
 * and falls back transparently to a clearly labeled local road estimate otherwise.
 * Never exposes API keys in responses or logs.
 */
export const deliveryLocationEmitter = new EventEmitter();

const isValidCoordinatePair = (point) => {
  if (!point) return false;
  const { latitude, longitude } = point;
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
};

const calculateSegmentKm = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const buildFallbackRoute = (origin, destination, version, fallbackReason) => {
  const hasCoords = isValidCoordinatePair(origin) && isValidCoordinatePair(destination);
  const distanceKm = hasCoords
    ? Number(
        (
          calculateSegmentKm(
            origin.latitude,
            origin.longitude,
            destination.latitude,
            destination.longitude
          ) * 1.25
        ).toFixed(2)
      )
    : 5.0;

  const estimatedMinutes = Math.max(5, Math.round((distanceKm / 30) * 60));

  return {
    version,
    provider: 'local-road-estimate-fallback',
    isLiveRoute: false,
    fallbackReason,
    distanceKm,
    estimatedMinutes,
    eta: new Date(Date.now() + estimatedMinutes * 60 * 1000).toISOString(),
    geometry: hasCoords
      ? [
          [origin.longitude, origin.latitude],
          [destination.longitude, destination.latitude],
        ]
      : [],
    createdAt: new Date().toISOString(),
  };
};

/**
 * Plans a road route between origin and destination using OpenRouteService when configured.
 * Supports request timeout and clearly distinguishes fallback estimates from live routes.
 */
export const planRoadRoute = async (origin, destination, version = 1, options = {}) => {
  const apiKey =
    options.apiKey !== undefined
      ? options.apiKey
      : process.env.OPENROUTESERVICE_API_KEY || env.openRouteServiceApiKey;
  const timeoutMs = options.timeoutMs ?? env.openRouteServiceTimeoutMs ?? 5000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  if (!isValidCoordinatePair(origin) || !isValidCoordinatePair(destination)) {
    return buildFallbackRoute(origin, destination, version, 'INVALID_COORDINATES');
  }

  if (!apiKey) {
    return buildFallbackRoute(origin, destination, version, 'MISSING_API_KEY');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(ORS_DIRECTIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        coordinates: [
          [origin.longitude, origin.latitude],
          [destination.longitude, destination.latitude],
        ],
      }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      return buildFallbackRoute(origin, destination, version, 'RATE_LIMITED');
    }

    if (!response.ok) {
      return buildFallbackRoute(origin, destination, version, 'API_ERROR');
    }

    const data = await response.json();
    const feature = data?.features?.[0];
    const summary = feature?.properties?.summary;
    const geometry = feature?.geometry?.coordinates;

    if (
      !summary ||
      typeof summary.distance !== 'number' ||
      typeof summary.duration !== 'number' ||
      !Array.isArray(geometry) ||
      geometry.length < 2
    ) {
      return buildFallbackRoute(origin, destination, version, 'INVALID_RESPONSE');
    }

    const distanceKm = Number((summary.distance / 1000).toFixed(2));
    const estimatedMinutes = Math.max(1, Math.round(summary.duration / 60));

    return {
      version,
      provider: 'openrouteservice',
      isLiveRoute: true,
      fallbackReason: null,
      distanceKm,
      estimatedMinutes,
      eta: new Date(Date.now() + estimatedMinutes * 60 * 1000).toISOString(),
      geometry,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    const reason = error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    return buildFallbackRoute(origin, destination, version, reason);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Calculates progress percentage (0-100) along the ORIGINAL planned road route geometry.
 * Uses cumulative road-segment distance rather than straight-line distance from start to end.
 */
export const calculateRouteProgressPercent = (originalRoute, currentCoords) => {
  if (
    !originalRoute ||
    !Array.isArray(originalRoute.geometry) ||
    originalRoute.geometry.length < 2 ||
    !isValidCoordinatePair(currentCoords)
  ) {
    return null;
  }

  const coords = originalRoute.geometry;
  const cumulativeKm = [0];
  let totalKm = 0;

  for (let i = 1; i < coords.length; i += 1) {
    const [prevLon, prevLat] = coords[i - 1];
    const [currLon, currLat] = coords[i];
    totalKm += calculateSegmentKm(prevLat, prevLon, currLat, currLon);
    cumulativeKm.push(totalKm);
  }

  if (totalKm <= 0) return 100;

  // Locate the nearest point along the planned road route polyline
  let nearestIndex = 0;
  let nearestDistance = Infinity;
  for (let i = 0; i < coords.length; i += 1) {
    const [lon, lat] = coords[i];
    const dist = calculateSegmentKm(currentCoords.latitude, currentCoords.longitude, lat, lon);
    if (dist < nearestDistance) {
      nearestDistance = dist;
      nearestIndex = i;
    }
  }

  const ratio = cumulativeKm[nearestIndex] / totalKm;
  return Number(Math.max(0, Math.min(100, ratio * 100)).toFixed(2));
};

/**
 * Publishes an authorized live location event for downstream WebSocket subscribers.
 */
export const broadcastDeliveryLocation = ({ deliveryId, shelterId, location }) => {
  deliveryLocationEmitter.emit(`delivery:${deliveryId}`, {
    deliveryId,
    shelterId,
    location,
  });
};
