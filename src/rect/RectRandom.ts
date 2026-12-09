import { Random } from '../util/Random';

/**
 * Tiny deterministic PRNG (mulberry32). Seeded so a rect chart renders the
 * exact same picture every time instead of flickering on each paint.
 * Now simply a `Random` (same sequence), kept for the rect kit's API.
 */
export class RectRandom extends Random {

    public constructor(seed: number) {
        super(seed, 'mulberry32');
    }

}
