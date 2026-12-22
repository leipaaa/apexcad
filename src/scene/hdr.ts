import * as THREE from 'three';

/** Brightness (linear luminance) above which a pixel blooms, and the cap on everything that is not marked with glow(). */
export const BLOOM_FROM = 1.25;
const CAP = 1.2;

/*
 * A key light on polished steel is far brighter than a spark, so a threshold alone would make every bare part bloom.
 * Lit materials are therefore capped just below it (tone mapping has them near white by then); only glow() may exceed it.
 */
const TAG = '/* hdr cap */', chunk = THREE.ShaderChunk as Record<string, string>;
if (!chunk.opaque_fragment.includes(TAG)) chunk.opaque_fragment = `${TAG}
#ifdef STANDARD
{
	#ifdef HDR_GLOW
		vec3 lit = max( outgoingLight - totalEmissiveRadiance, vec3( 0.0 ) );
	#else
		vec3 lit = outgoingLight;
	#endif
	float y = dot( lit, vec3( 0.2126, 0.7152, 0.0722 ) );
	outgoingLight += lit * ( min( 1.0, ${CAP.toFixed(2)} / max( y, 1e-4 ) ) - 1.0 );
	#ifdef HDR_GLOW
		// brighter face on, darker towards the edge: a glowing pipe keeps its round shape
		outgoingLight += totalEmissiveRadiance * ( mix( 0.35, 1.3, saturate( dot( normal, geometryViewDir ) ) ) - 1.0 );
	#endif
}
#endif
${chunk.opaque_fragment}`;

/** Let this material's own light (not its reflections) go past the bloom threshold. Clones need it again. */
export function glow<M extends THREE.MeshStandardMaterial>(m: M): M {
  if (!('HDR_GLOW' in (m.defines ?? {}))) { m.defines = { ...m.defines, HDR_GLOW: '' }; m.needsUpdate = true; }
  return m;
}

/** 0..1 share of a flash to show: at speed each video frame lands on a random part of the cycle, so full flashes would strobe. */
export const flashCalm = (rpm: number, dt: number, timeScale: number) => Math.max(0.3, Math.min(1, 120 / Math.max(1, rpm * 6 * dt * timeScale)));
