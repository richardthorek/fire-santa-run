# Fire Station Locations Dataset Integration

## Overview

This document describes the integration of the Rural & Country Fire Service (RFS) Facilities dataset from the Digital Atlas of Australia into the Fire Santa Run application.

## Dataset Information

- **Source**: [Digital Atlas of Australia - Rural & Country Fire Service Facilities](https://digital.atlas.gov.au/datasets/digitalatlas::rural-country-fire-service-facilities/api)
- **API Endpoint**: `https://services.ga.gov.au/gis/rest/services/Emergency_Management_Facilities/MapServer/4`
- **API Type**: ArcGIS MapServer (REST API) - Geoscience Australia
- **Coverage**: All Australian states and territories
- **Dataset Size**: ~4,486 fire service facilities (as of Dec 2024)
- **Update Frequency**: Regularly updated by Geoscience Australia
- **License**: Creative Commons Attribution 4.0 International (CC BY 4.0)

## Dataset Schema

The dataset includes the following key fields (field names are lowercase in the API):

| Field | Type | Description |
|-------|------|-------------|
| `objectid` | number | Unique identifier for each facility |
| `facility_name` | string | Official name of the fire service facility |
| `facility_address` | string | Street address of the facility |
| `facility_state` | string | Australian state/territory (NEW SOUTH WALES, VICTORIA, etc.) |
| `facility_lat` | string | Latitude (WGS84) |
| `facility_long` | string | Longitude (WGS84) |
| `facility_operationalstatus` | string | Operational status of the facility |
| `abs_suburb` | string | Suburb name |
| `abs_postcode` | string | Postcode |
| `facility_date` | number | Last update timestamp |

**Note:** The API returns coordinates in the geometry object as `{x: longitude, y: latitude}` in WGS84 (EPSG:4326).

## Architecture

### Development Mode (localStorage)

In development mode (`VITE_DEV_MODE=true`), RFS station data is:
1. Fetched directly from the ArcGIS API via the frontend
2. Cached in browser `localStorage` for 7 days
3. Re-fetched automatically when cache expires

### Production mode

There is no `server/` proxy route for this dataset today — production also
fetches directly from the ArcGIS API client-side, the same as dev mode. A
`/api/rfs-stations` proxy (to sidestep CORS/rate limits and cache
server-side) was speculative/never implemented; the API in "Usage" below
already tolerates calling the ArcGIS endpoint directly, and no such route
exists in `server/src/routes/` to call instead.

## Usage

### Frontend (TypeScript/React)

```typescript
import { 
  getAllStations, 
  searchStations, 
  findNearestStation,
  searchStationsByName,
  getStationsByState,
} from '@/utils/rfsData';

// Get all stations (cached)
const allStations = await getAllStations();

// Search by name
const stations = await searchStationsByName('Griffith', 10);

// Find nearest station to coordinates
const nearest = await findNearestStation([143.5, -37.5], 50); // [lng, lat], 50km radius

// Search by state
const nswStations = await getStationsByState('NSW');

// Advanced search
const results = await searchStations({
  state: 'VIC',
  suburb: 'Melbourne',
  nearLocation: {
    coordinates: [144.9631, -37.8136],
    radiusKm: 25,
  },
  limit: 20,
});
```

### API Endpoint

**Endpoint**: `GET /api/rfs-stations`

**Query Parameters**:
- `state` (optional): Filter by Australian state (e.g., NSW, VIC, QLD)
- `name` (optional): Search by station name (partial match)
- `suburb` (optional): Filter by suburb
- `postcode` (optional): Filter by postcode
- `lat`, `lng`, `radius` (optional): Find stations near location (radius in km)
- `limit` (optional): Max number of results (default: 100)

**Example Requests**:

There is no proxy endpoint to call — query the ArcGIS source directly (see
the removed `utils/fireStationData.ts` (see git history) for the exact query shape used
client-side):

```bash
curl "https://services.ga.gov.au/gis/rest/services/Emergency_Management_Facilities/MapServer/4/query?where=facility_state='VICTORIA'&outFields=*&f=json"
```

**Response Format**:

```json
{
  "stations": [
    {
      "id": 1234,
      "name": "Griffith Rural Fire Service",
      "address": "123 Main Street",
      "state": "NSW",
      "suburb": "Griffith",
      "postcode": "2680",
      "coordinates": [146.0396, -34.2873],
      "operationalStatus": "Operational",
      "lastUpdated": "2024-01-15T00:00:00.000Z"
    }
  ],
  "count": 1
}
```

## Caching Strategy

### Why Caching?

The RFS dataset contains thousands of records. Fetching on every page load would be slow and wasteful. Our caching strategy ensures:
- Fast lookups (< 50ms after initial load)
- Reduced API calls
- Offline capability (in dev mode)
- Lower bandwidth usage

### Cache Configuration

- **Cache Duration**: 7 days (development), 24 hours (API responses)
- **Cache Key**: `rfs-stations-cache`
- **Cache Version**: `1.0.0` (incremented when schema changes)
- **Storage**: `localStorage` (dev mode) or HTTP cache (production)

### Cache Management

```typescript
import { clearCache, getCacheInfo } from '@/utils/rfsData';

// Check cache status
const info = getCacheInfo();
console.log(info);
// { isCached: true, lastFetched: Date, stationCount: 2500 }

// Clear cache (forces re-fetch)
clearCache();
```

## Integration Points

### 1. Brigade Onboarding

When creating a new brigade, suggest station names based on location:

```typescript
import { findNearestStation } from '@/utils/rfsData';

async function suggestBrigadeName(userLocation: [number, number]) {
  const station = await findNearestStation(userLocation, 50);
  if (station) {
    return station.name; // e.g., "Griffith Rural Fire Service"
  }
  return null;
}
```

### 2. Route Planning

Set default map center based on brigade's station location:

```typescript
import { searchStationsByName } from '@/utils/rfsData';

async function getDefaultMapCenter(brigadeName: string) {
  const stations = await searchStationsByName(brigadeName, 1);
  if (stations.length > 0) {
    return stations[0].coordinates; // [lng, lat]
  }
  return [133.7751, -25.2744]; // Default: center of Australia
}
```

### 3. Brigade Discovery

Show nearby brigades to users based on their location:

```typescript
import { searchStations } from '@/utils/rfsData';

async function findNearbyBrigades(userLocation: [number, number]) {
  return await searchStations({
    nearLocation: {
      coordinates: userLocation,
      radiusKm: 100,
    },
    limit: 10,
  });
}
```

## Performance Considerations

### Initial Load Time

- **First visit**: ~3-8 seconds to fetch and cache all stations (4,486 records as of Dec 2024)
- **Subsequent visits**: < 50ms (loaded from cache)

### Data Size

- Full dataset: ~600KB - 1.2MB JSON (compressed)
- Total stations: 4,486 facilities
- Each station record: ~200-300 bytes

### Optimization Tips

1. **Lazy Loading**: Only fetch when needed (e.g., when user opens brigade search)
2. **Progressive Loading**: Show results as they're fetched (pagination)
3. **Preloading**: Start fetch in background on app load
4. **Indexed Search**: Use Map/Set for O(1) lookups if searching frequently

```typescript
// Example: Preload on app initialization
import { getAllStations } from '@/utils/rfsData';

// Start loading in background
getAllStations().catch(err => {
  console.warn('Failed to preload RFS stations:', err);
});
```

## Testing

### Development Mode Testing

```bash
# Start dev server
npm run dev

# Open browser console
const { getAllStations } = await import('/src/utils/rfsData.ts');
const stations = await getAllStations();
console.log(`Loaded ${stations.length} stations`);
```

### API testing

There's no local proxy to start — test the ArcGIS source directly, the same
call the frontend makes:

```bash
curl "https://services.ga.gov.au/gis/rest/services/Emergency_Management_Facilities/MapServer/4/query?where=facility_state='NEW SOUTH WALES'&outFields=*&resultRecordCount=5&f=json"
```

## Troubleshooting

### Cache Issues

If cached data seems stale or corrupted:

```typescript
import { clearCache } from '@/utils/rfsData';
clearCache();
location.reload();
```

### API Errors

Check browser console for errors. Common issues:
- Network connectivity
- CORS (use API proxy in production)
- Rate limiting (should not occur with caching)

### Empty Results

If searches return no results:
- Check state abbreviations (use uppercase: NSW, VIC, not nsw, vic)
- Verify coordinates are in correct format: [longitude, latitude]
- Check radius is reasonable (50-100km for rural areas)

## Future Enhancements

Potential improvements for future phases:

1. **Azure Table Storage**: Store preprocessed data in Table Storage for faster queries
2. **Fuzzy Search**: Add fuzzy string matching for typo tolerance
3. **Geocoding**: Reverse geocode user location to find state automatically
4. **Brigade Verification**: Cross-reference user's brigade claim with station data
5. **Analytics**: Track which stations/brigades are most active
6. **Offline Support**: PWA with IndexedDB for full offline capability

## References

- [ArcGIS REST API Documentation](https://developers.arcgis.com/rest/services-reference/enterprise/query-feature-service/)
- [Digital Atlas Dataset](https://digital.atlas.gov.au/datasets/digitalatlas::rural-country-fire-service-facilities/about)
- [Haversine Formula (distance calculation)](https://en.wikipedia.org/wiki/Haversine_formula)
