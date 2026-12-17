import type { CSSProperties, JSX, Ref } from 'react';

export type ReducedMotion = 'still' | 'idle' | 'ignore';
export type KnightClip = 'idle' | 'cape' | 'dodge' | 'jump' | 'attack' | 'land';
export type DragonClip = 'idle' | 'wings' | 'head' | 'fire' | 'hit' | 'recover';
/** Folder URL holding the PNGs, or a map of file name to URL. Omit to let the bundler resolve them. */
export type Assets = string | Record<string, string>;

export interface SceneOptions {
  /** 1 = normal speed. */
  speed?: number;
  playing?: boolean;
  /** false plays the battle once, then stops on the opening pose. */
  loop?: boolean;
  /** When the system asks for reduced motion: one still pose, breathing only, or the full battle. Default 'still'. */
  reducedMotion?: ReducedMotion;
  assets?: Assets;
  onReady?: () => void;
  onLoop?: () => void;
  onComplete?: () => void;
  onError?: (error: Error) => void;
}

export interface CanvasSceneOptions extends SceneOptions {
  /** Scale of the knight and slash, clamped to 1–1.5; above 1 the canvas grows from 416×222 to 440×266. */
  knightScale?: number;
}

export interface CharacterController<Clip extends string = string> {
  /** Detach from the battle and play one clip. While either character is detached, effects are hidden. */
  play(clip: Clip, options?: { fps?: number; loop?: boolean; onEnd?: (c: CharacterController<Clip>) => void }): this;
  /** Return to the battle timeline. */
  follow(): this;
}

export interface Scene {
  readonly knight: CharacterController<KnightClip>;
  readonly dragon: CharacterController<DragonClip>;
  /** Length of one loop, in seconds. */
  readonly duration: number;
  readonly time: number;
  readonly playing: boolean;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  update(options: Partial<CanvasSceneOptions>): void;
  redraw(): void;
  destroy(): void;
}

export interface KnightDragonAnimationProps extends Omit<SceneOptions, 'onReady'> {
  /** Any CSS size. Default '100%'. */
  width?: number | string;
  /** Any CSS size. Default 'auto' (keeps 416:222). */
  height?: number | string;
  /** Accessible description. */
  label?: string;
  className?: string;
  style?: CSSProperties;
  controllerRef?: Ref<Scene | null>;
  onReady?: (scene: Scene) => void;
}

export function KnightDragonAnimation(props: KnightDragonAnimationProps): JSX.Element;
export default KnightDragonAnimation;
export function createKnightDragon(canvas: HTMLCanvasElement, options?: CanvasSceneOptions): Scene;
