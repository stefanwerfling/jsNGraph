/**
 * jsngraph/ocean — a kit for illustrated ocean scenes: OceanBox (the sea as a
 * cut-open box: surface, swell, water column, light rays, depth scale),
 * exchangeable land — OceanTerrain with IslandTerrain (radial island with
 * valleys), CoastTerrain (a stretch of mainland coast) and GridTerrain
 * (measured heights) — painted by TerrainPainter, OceanRoute (Catmull-Rom
 * route timed by a speed function) and OceanSprites (animals and a boat drawn
 * with canvas paths). Importing this subpath alone keeps the other parts out
 * of a bundle.
 */
export { OceanBox } from './ocean/OceanBox';
export type { OceanBoxOptions, OceanCutSide, OceanSwellOptions, OceanRaysOptions } from './ocean/OceanBox';
export { OceanTerrain, IslandTerrain, CoastTerrain, GridTerrain } from './ocean/OceanTerrain';
export type {
    OceanRgb, OceanTerrainPalette, OceanValley, OceanBump, IslandTerrainOptions, CoastTerrainOptions, GridTerrainOptions
} from './ocean/OceanTerrain';
export { TerrainPainter } from './ocean/TerrainPainter';
export type { OceanProjector, TerrainPainterOptions, TerrainFace } from './ocean/TerrainPainter';
export { OceanRoute } from './ocean/OceanRoute';
export type { OceanPoint, OceanRoutePosition, OceanRouteOptions } from './ocean/OceanRoute';
export { OceanSprites } from './ocean/OceanSprites';
