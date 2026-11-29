-- Cached map lookups for mileage (home base → job → dump → home base): an address's position, and the road
-- distance between two addresses. Free services (Photon, OSRM) are asked once per address / pair.
CREATE TABLE geo_cache(address_key TEXT PRIMARY KEY, address TEXT NOT NULL, lat REAL, lon REAL, found INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE drive_cache(pair_key TEXT PRIMARY KEY, miles REAL NOT NULL, minutes REAL, source TEXT NOT NULL CHECK(source IN ('road','estimate')), at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
