import { fileName, type MediaRef } from '../../core/media';
import { useHost } from './host';

let pending = Promise.resolve();
export function saveFavorites(items: MediaRef[], group: string, toggle = false, label?: string) {
  pending = pending
    .then(async () => {
      const host = useHost.getState();
      const favorites = new Map(host.settings?.favorites?.map((f) => [f.path, f]));
      for (const m of items) {
        if (toggle && favorites.has(m.path)) favorites.delete(m.path);
        else favorites.set(m.path, { path: m.path, label: label || favorites.get(m.path)?.label || fileName(m.path), group });
      }
      await host.saveSettings({ favorites: [...favorites.values()] });
    })
    .catch(() => {
      /* saveSettings already shows the error */
    });
  return pending;
}
export function toggleFavorite(media: MediaRef, label?: string) {
  return saveFavorites([media], '未分类', true, label);
}
