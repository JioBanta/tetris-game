/**
 * Maps active pointer ids to game key codes so several fingers can hold
 * different controls at once (e.g. move left while soft-dropping). One
 * pointer belongs to one key until it lifts or the pointer is cancelled.
 */
export class PointerKeyMap {
  readonly #byPointer = new Map<number, string>();

  /** Returns true when the pointer claimed a key (false if it was already down). */
  down(pointerId: number, code: string): boolean {
    if (this.#byPointer.has(pointerId)) return false;
    this.#byPointer.set(pointerId, code);
    return true;
  }

  /** Releases the pointer; returns the key code it was holding, or null. */
  up(pointerId: number): string | null {
    const code = this.#byPointer.get(pointerId) ?? null;
    this.#byPointer.delete(pointerId);
    return code;
  }

  /** Releases every held pointer (blur/cancel safety) and returns its codes. */
  releaseAll(): string[] {
    const codes = [...this.#byPointer.values()];
    this.#byPointer.clear();
    return codes;
  }

  get size(): number {
    return this.#byPointer.size;
  }
}
