// 2D skeletal art from SkelForm (.skf). Not built yet: the file format is
// undocumented, so this waits for a sample export to check it against
// (DESIGN.md §5 "Risks"). It takes its place in the scene and draws nothing.
import type { ArtAdapter, ArtAsset } from './types';

export class SkelformAdapter implements ArtAdapter {
  constructor(private asset: ArtAsset) {}

  async load() {
    console.warn(`[art] "${this.asset.id}": SkelForm art is not supported yet, so it is not shown.`);
  }
  play() {}
  update() {}
  dispose() {}
}
