import type { Request } from 'express';
import {
  aniVaultGetCategorizedServers,
  aniVaultResolveServerStream,
  type CategorizedServerItem,
} from '../anivaultClient.ts';

export type { CategorizedServerItem };
export type CategorizedServersResponse = Awaited<ReturnType<typeof aniVaultGetCategorizedServers>>;

export async function buildCategorizedServers(
  title: string,
  episode: number,
  activeType: 'sub' | 'dub' = 'dub'
): Promise<CategorizedServersResponse> {
  return aniVaultGetCategorizedServers({
    title,
    ep: episode,
    type: activeType,
  });
}

export async function resolveCategorizedStream(
  _req: Request,
  params: {
    serverId: string;
    provider: string;
    category: string;
    lang?: string;
    title: string;
    malId?: number;
    anilistId?: number;
    ep: number;
    type: 'sub' | 'dub';
  }
) {
  return aniVaultResolveServerStream(params);
}
