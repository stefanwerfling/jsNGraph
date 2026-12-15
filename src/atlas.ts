/**
 * jsngraph/atlas — building blocks for star maps and other plane atlases:
 * SpiralArms (log-spiral arm model + seeded scatter), PlanarLanes (local,
 * crossing-free lane networks over scattered points) with LaneNetwork
 * (shortest paths, load per lane, pieces), InfluenceTerritory (realms from
 * influence discs on a grid: owner lookup, marching-squares borders, label
 * rims, fill image) and GalaxyPainter (procedural galaxy textures with
 * protected paint stages and a palette registry), PlanetSurface (procedural
 * planet surfaces: bake once, compose life/civilisation levels, probe) and
 * PlanetGlobe (a turning planet on canvas). Importing this subpath
 * alone keeps the other parts out of a bundle.
 */
export { SpiralArms } from './atlas/SpiralArms';
export type { SpiralArm, SpiralArmsOptions } from './atlas/SpiralArms';
export { PlanarLanes, LaneNetwork } from './atlas/PlanarLanes';
export type { LanePoint, Lane, LanePath, PlanarLanesOptions } from './atlas/PlanarLanes';
export { InfluenceTerritory } from './atlas/InfluenceTerritory';
export type { InfluenceSource, InfluenceTerritoryOptions, TerritoryPixelsOptions } from './atlas/InfluenceTerritory';
export { GalaxyPainter } from './atlas/GalaxyPainter';
export type { GalaxyKind, GalaxyPalette, GalaxySpec, GalaxyPaintContext, GalaxyPainterOptions } from './atlas/GalaxyPainter';
export { PlanetSurface, PlanetNoise } from './atlas/PlanetSurface';
export type {
    PlanetPalette, PlanetKind, PlanetCityTerrain, PlanetSpec, PlanetCity, PlanetBake, PlanetTexture, PlanetProbe
} from './atlas/PlanetSurface';
export { PlanetGlobe } from './atlas/PlanetGlobe';
export type { PlanetRing, PlanetMoon, PlanetAurora, PlanetGlobeOptions, PlanetGlobeHit, PlanetGlobeEvents } from './atlas/PlanetGlobe';
export { GalaxyScene } from './atlas/GalaxyScene';
export type { SceneDisc, SceneMarker, SceneMarkerKind, ScenePath, ScenePoint, GalaxySceneData, GalaxySceneOptions, GalaxySceneEvents, SceneMarkerEvent, SceneDiscEvent } from './atlas/GalaxyScene';
export { GalaxySceneGeometry } from './atlas/GalaxySceneGeometry';
export type { SceneVec3, DiscBasis, SpiralArmModel, LabelBox } from './atlas/GalaxySceneGeometry';
