---

type: Plan
title: Map data
description: Editable geography and source assets, native map formats and generated spatial data.
status: draft
sources:

- id: installed-map
  resource: "Geoplanetical 1.2.2 archive, renderer/runtime-data and renderer/textures. Inspected decompressed province TopoJSON."
- id: geojson
  resource: https://datatracker.ietf.org/doc/html/rfc7946

---

# Map data

A map needs artwork, geometry and the simulation's view of that geometry. In the inspected 1.2.2 installation they are separate assets. `provinces-10m.json.gz` is TopoJSON with a province geometry collection. The archive also contains Earth day, normal, cloud and specular textures, a spherical navigation mesh, sea lanes, terrain speeds, transport route paths and transport calibration. Replacing a globe texture changes its appearance. Changing a province boundary, starting owner or movement network uses the corresponding geographic data.

## Authoring shape

Include the map datasets in the versioned vanilla reference. Give authors editable geometry, location and ownership records, plus the relevant source assets they can reference or replace. Keep the geographic catalog in the same folder-based [data workflow](data.md). A typical custom map could have the following structure.

```text
data/maps/seven-realms/
  world.json
  provinces.geojson
  ownership.json
  cities.json
  ports.json
  sea-lanes.json
  textures/
    surface.png
```

`world.json` names the renderer provider and references the map files. Separate polygon geometry from political ownership so a historical scenario can change a border assignment while reusing existing province shapes. For Earth-like or spherical maps using geographic coordinates, accept GIS-editable vector formats such as GeoJSON with a documented coordinate convention. The mod author can edit polygons in a GIS tool and export them. Native packaged formats, GPU textures and rebuildable indexes are compiler or adapter outputs. A different projection can later define its own geometry and renderer provider under the [conversion plan](total-conversions.md). See the [GeoJSON standard](https://datatracker.ietf.org/doc/html/rfc7946).

## Build and validate

Use stable province and location IDs across the map, scenario and game runtime. Resolve the final edited map before building renderer meshes and picking indexes. Derive or validate required simulation inputs against that same map, including adjacency, movement links, route paths, terrain and transport calibration. A build report should attribute invalid geometry, missing endpoints or ownership references to their source file. Some world data, such as ports or sea lane connections, can be deliberately authored. Some support data can be generated from the resulting network. Establish which native artifacts can be rebuilt and which require a separate provider before promising custom maps.

The first geographic tests should change an owner on existing geometry, then supply a tiny custom map with a few provinces and ports. Verify that clicking and moving on the globe reach the same province IDs and neighbors that the worker uses, and that routes, overlays, snapshots and saves agree on the selected world. Keep a texture-only replacement as a separate asset test.
