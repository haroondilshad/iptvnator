import { inject, Injectable, NgZone } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { invoke, Channel } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { getVersion } from '@tauri-apps/api/app';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { platform } from '@tauri-apps/plugin-os';
import Database from '@tauri-apps/plugin-sql';
import { PlaylistActions } from 'm3u-state';
import { DataService } from 'services';
import {
    AUTO_UPDATE_PLAYLISTS,
    ERROR,
    Playlist,
    PLAYLIST_PARSE_BY_URL,
    PLAYLIST_UPDATE,
    XTREAM_RESPONSE,
    XTREAM_REQUEST,
} from 'shared-interfaces';
import { AppConfig } from '../../environments/environment';

@Injectable({
    providedIn: 'root',
})
export class TauriService extends DataService {
    private eventListeners: Map<string, UnlistenFn> = new Map();
    private readonly snackBar = inject(MatSnackBar);
    private readonly store = inject(Store);
    private readonly translateService = inject(TranslateService);
    private readonly ngZone = inject(NgZone);
    
    private db: Database | null = null;
    private appVersion: string = AppConfig.version;
    private platformName: string = 'unknown';

    constructor() {
        super();
        console.log('Tauri service initialized...');
        this.initializeAsync();
    }

    private async initializeAsync() {
        try {
            // Get platform
            this.platformName = await platform();
            
            // Get app version
            this.appVersion = await getVersion();
            
            // Initialize database
            this.db = await Database.load('sqlite:iptvnator.db');
            
            // Setup player error listener
            this.setupPlayerErrorListener();
        } catch (error) {
            console.error('Failed to initialize Tauri service:', error);
        }
    }

    private async setupPlayerErrorListener() {
        try {
            const unlisten = await listen<{ player: string; message: string }>('player-error', (event) => {
                this.ngZone.run(() => {
                    console.error(`${event.payload.player} Error:`, event.payload.message);
                    this.snackBar.open(
                        `${event.payload.player} Error: ${event.payload.message}`,
                        'Close',
                        {
                            duration: 7000,
                            panelClass: ['error-snackbar'],
                        }
                    );
                });
            });
            this.eventListeners.set('player-error', unlisten);
        } catch (error) {
            console.error('Failed to setup player error listener:', error);
        }
    }

    getAppVersion(): string {
        return this.appVersion;
    }

    async sendIpcEvent(type: string, payload?: unknown) {
        if (type === PLAYLIST_PARSE_BY_URL) {
            return this.fetchM3uPlaylistFromUrl(payload as Partial<Playlist>);
        } else if (type === PLAYLIST_UPDATE) {
            return this.updateM3uPlaylistFromFile(
                payload as {
                    id: string;
                    filePath?: string;
                    url?: string;
                    title: string;
                }
            );
        } else if (type === XTREAM_REQUEST) {
            return await this.forwardXtreamRequest(
                payload as { url: string; params: Record<string, string> }
            );
        } else if (type === 'STALKER_REQUEST') {
            return this.fetchStalkerData(
                payload as {
                    url: string;
                    macAddress: string;
                    params: Record<string, string>;
                }
            );
        } else if (type === 'OPEN_MPV_PLAYER') {
            const data = payload as any;
            try {
                return await invoke('open_mpv_player', {
                    options: {
                        url: data.url,
                        title: data.title ?? null,
                        userAgent: data['user-agent'] ?? null,
                        referer: data.referer ?? null,
                        origin: data.origin ?? null,
                    }
                });
            } catch (error: any) {
                const errorMessage = error?.message || String(error);
                this.snackBar.open(
                    `Error launching MPV: ${errorMessage}`,
                    'Close',
                    { duration: 5000 }
                );
                console.error('MPV launch error:', error);
                throw error;
            }
        } else if (type === 'OPEN_VLC_PLAYER') {
            const data = payload as any;
            try {
                return await invoke('open_vlc_player', {
                    options: {
                        url: data.url,
                        title: data.title ?? null,
                        userAgent: data['user-agent'] ?? null,
                        referer: data.referer ?? null,
                        origin: data.origin ?? null,
                    }
                });
            } catch (error: any) {
                const errorMessage = error?.message || String(error);
                this.snackBar.open(
                    `Error launching VLC: ${errorMessage}`,
                    'Close',
                    { duration: 5000 }
                );
                console.error('VLC launch error:', error);
                throw error;
            }
        } else if (type === AUTO_UPDATE_PLAYLISTS) {
            // TODO: Implement auto update playlists via HTTP plugin
            console.log('Auto update playlists not yet implemented for Tauri');
        } else {
            console.log('Unknown type', type);
        }
    }

    private async fetchStalkerData(payload: {
        url: string;
        macAddress: string;
        params: Record<string, string>;
    }) {
        try {
            const response = await invoke<{ payload: any; token?: string }>('stalker_request', {
                payload: {
                    url: payload.url,
                    mac: payload.macAddress,
                    action: payload.params.action || 'handshake',
                    params: payload.params,
                }
            });
            return response;
        } catch (err: any) {
            console.error('Stalker request error:', err);
            this.snackBar.open(
                `Error: ${err.message ?? 'Not found'}, status: ${err.status ?? 404}`,
                'Close',
                { duration: 5000 }
            );
            throw err;
        }
    }

    private async fetchM3uPlaylistFromUrl(payload: Partial<Playlist>) {
        try {
            // Use HTTP plugin to fetch playlist
            const response = await fetch(payload.url!);
            const text = await response.text();
            
            // Parse the M3U playlist (using frontend parser)
            const playlist = {
                url: payload.url,
                content: text,
                // Add more fields as needed
            };
            
            this.store.dispatch(
                PlaylistActions.handleAddingPlaylistByUrl({
                    isTemporary: !!payload?.isTemporary,
                    playlist: playlist as any,
                })
            );
        } catch (error) {
            console.error('Failed to fetch playlist:', error);
        }
    }

    private async updateM3uPlaylistFromFile(data: {
        id: string;
        url?: string;
        filePath?: string;
        title: string;
    }) {
        try {
            let playlistContent: string;
            
            if (data.url && !data.filePath) {
                const response = await fetch(data.url);
                playlistContent = await response.text();
            } else if (data.filePath && !data.url) {
                playlistContent = await readTextFile(data.filePath);
            } else {
                console.error('Either url or filePath must be provided, but not both.');
                return;
            }

            const playlistObject = {
                content: playlistContent,
                title: data.title,
            };

            this.store.dispatch(
                PlaylistActions.updatePlaylist({
                    playlist: {
                        ...playlistObject,
                        _id: data.id,
                    } as any,
                    playlistId: data.id,
                })
            );

            this.snackBar.open(
                this.translateService.instant('HOME.PLAYLISTS.PLAYLIST_UPDATE_SUCCESS'),
                null as any,
                { duration: 2000 }
            );
        } catch (error) {
            console.error('Failed to update playlist:', error);
        }
    }

    private async forwardXtreamRequest(payload: {
        url: string;
        params: Record<string, string | number>;
    }) {
        try {
            // Ensure all params are strings (Rust expects HashMap<String, String>)
            const stringParams: Record<string, string> = {};
            for (const [key, value] of Object.entries(payload.params)) {
                stringParams[key] = String(value);
            }
            
            const response = await invoke<{ payload: any; action: string }>('xtream_request', {
                payload: {
                    url: payload.url,
                    params: stringParams,
                }
            });

            const result = {
                type: XTREAM_RESPONSE,
                payload: response.payload,
                action: response.action,
            };
            window.postMessage(result);
            return result;
        } catch (error: any) {
            const isStatusCheck = payload.params?.action === 'get_account_info';
            const errorMessage = typeof error === 'string' ? error : (error?.message || JSON.stringify(error));

            if (isStatusCheck) {
                console.log('Portal status check failed:', errorMessage);
            } else {
                console.error('Xtream request error:', errorMessage, 'Full error:', error);
            }

            if (!isStatusCheck) {
                this.snackBar.open(
                    `Error: ${errorMessage || 'Failed to connect to Xtream server'}`,
                    'Close',
                    { duration: 5000 }
                );
            }

            return {
                type: ERROR,
                status: error?.status ?? 500,
                message: errorMessage || 'Failed to connect to Xtream server',
            };
        }
    }

    removeAllListeners(type: string): void {
        if (type === 'all') {
            this.eventListeners.forEach((unlisten) => unlisten());
            this.eventListeners.clear();
        } else if (this.eventListeners.has(type)) {
            this.eventListeners.get(type)!();
            this.eventListeners.delete(type);
        }

        window.removeEventListener('message', this.getListenerForCommand(type));
    }

    private getListenerForCommand(_command: string): any {
        return () => {};
    }

    listenOn(command: string, callback: (...args: any[]) => void): void {
        window.addEventListener('message', callback);
    }

    getAppEnvironment(): string {
        return 'tauri';
    }

    // ==================== Database Operations ====================
    // These use the SQL plugin directly

    async dbCreatePlaylist(playlist: any): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            await this.db.execute(
                `INSERT INTO playlists (id, name, serverUrl, username, password, type, userAgent, origin, referrer, filePath, autoRefresh, macAddress, url)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
                [
                    playlist.id,
                    playlist.name,
                    playlist.serverUrl || null,
                    playlist.username || null,
                    playlist.password || null,
                    playlist.type,
                    playlist.userAgent || null,
                    playlist.origin || null,
                    playlist.referrer || null,
                    playlist.filePath || null,
                    playlist.autoRefresh ? 1 : 0,
                    playlist.macAddress || null,
                    playlist.url || null,
                ]
            );
            return { success: true };
        } catch (error) {
            console.error('Failed to create playlist:', error);
            return { success: false };
        }
    }

    async dbGetPlaylist(playlistId: string): Promise<any> {
        if (!this.db) return null;
        try {
            const result = await this.db.select<any[]>(
                'SELECT * FROM playlists WHERE id = $1',
                [playlistId]
            );
            return result[0] || null;
        } catch (error) {
            console.error('Failed to get playlist:', error);
            return null;
        }
    }

    async dbUpdatePlaylist(playlistId: string, updates: any): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            const fields = Object.keys(updates);
            const values = Object.values(updates);
            const setClause = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
            
            await this.db.execute(
                `UPDATE playlists SET ${setClause}, last_updated = CURRENT_TIMESTAMP WHERE id = $${fields.length + 1}`,
                [...values, playlistId]
            );
            return { success: true };
        } catch (error) {
            console.error('Failed to update playlist:', error);
            return { success: false };
        }
    }

    async dbDeletePlaylist(playlistId: string): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            await this.db.execute('DELETE FROM playlists WHERE id = $1', [playlistId]);
            return { success: true };
        } catch (error) {
            console.error('Failed to delete playlist:', error);
            return { success: false };
        }
    }

    async dbGetCategories(playlistId: string, type: string): Promise<any[]> {
        if (!this.db) return [];
        try {
            return await this.db.select<any[]>(
                'SELECT * FROM categories WHERE playlist_id = $1 AND type = $2 AND hidden = 0',
                [playlistId, type]
            );
        } catch (error) {
            console.error('Failed to get categories:', error);
            return [];
        }
    }

    async dbHasCategories(playlistId: string, type: string): Promise<boolean> {
        if (!this.db) return false;
        try {
            const result = await this.db.select<any[]>(
                'SELECT COUNT(*) as count FROM categories WHERE playlist_id = $1 AND type = $2',
                [playlistId, type]
            );
            return result[0]?.count > 0;
        } catch (error) {
            console.error('Failed to check categories:', error);
            return false;
        }
    }

    async dbGetContent(playlistId: string, type: string): Promise<any[]> {
        if (!this.db) return [];
        try {
            return await this.db.select<any[]>(
                `SELECT c.* FROM content c
                 INNER JOIN categories cat ON c.category_id = cat.id
                 WHERE cat.playlist_id = $1 AND c.type = $2`,
                [playlistId, type]
            );
        } catch (error) {
            console.error('Failed to get content:', error);
            return [];
        }
    }

    async dbHasContent(playlistId: string, type: string): Promise<boolean> {
        if (!this.db) return false;
        try {
            const result = await this.db.select<any[]>(
                `SELECT COUNT(*) as count FROM content c
                 INNER JOIN categories cat ON c.category_id = cat.id
                 WHERE cat.playlist_id = $1 AND c.type = $2`,
                [playlistId, type]
            );
            return result[0]?.count > 0;
        } catch (error) {
            console.error('Failed to check content:', error);
            return false;
        }
    }

    async dbAddFavorite(contentId: number, playlistId: string): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            await this.db.execute(
                'INSERT OR IGNORE INTO favorites (content_id, playlist_id) VALUES ($1, $2)',
                [contentId, playlistId]
            );
            return { success: true };
        } catch (error) {
            console.error('Failed to add favorite:', error);
            return { success: false };
        }
    }

    async dbRemoveFavorite(contentId: number, playlistId: string): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            await this.db.execute(
                'DELETE FROM favorites WHERE content_id = $1 AND playlist_id = $2',
                [contentId, playlistId]
            );
            return { success: true };
        } catch (error) {
            console.error('Failed to remove favorite:', error);
            return { success: false };
        }
    }

    async dbIsFavorite(contentId: number, playlistId: string): Promise<boolean> {
        if (!this.db) return false;
        try {
            const result = await this.db.select<any[]>(
                'SELECT COUNT(*) as count FROM favorites WHERE content_id = $1 AND playlist_id = $2',
                [contentId, playlistId]
            );
            return result[0]?.count > 0;
        } catch (error) {
            console.error('Failed to check favorite:', error);
            return false;
        }
    }

    async dbGetFavorites(playlistId: string): Promise<any[]> {
        if (!this.db) return [];
        try {
            return await this.db.select<any[]>(
                `SELECT c.* FROM content c
                 INNER JOIN favorites f ON c.id = f.content_id
                 WHERE f.playlist_id = $1`,
                [playlistId]
            );
        } catch (error) {
            console.error('Failed to get favorites:', error);
            return [];
        }
    }

    async dbAddRecentItem(contentId: number, playlistId: string): Promise<{ success: boolean }> {
        if (!this.db) return { success: false };
        try {
            await this.db.execute(
                `INSERT OR REPLACE INTO recently_viewed (content_id, playlist_id, viewed_at)
                 VALUES ($1, $2, CURRENT_TIMESTAMP)`,
                [contentId, playlistId]
            );
            return { success: true };
        } catch (error) {
            console.error('Failed to add recent item:', error);
            return { success: false };
        }
    }

    async dbGetRecentItems(playlistId: string): Promise<any[]> {
        if (!this.db) return [];
        try {
            return await this.db.select<any[]>(
                `SELECT c.*, rv.viewed_at FROM content c
                 INNER JOIN recently_viewed rv ON c.id = rv.content_id
                 WHERE rv.playlist_id = $1
                 ORDER BY rv.viewed_at DESC
                 LIMIT 50`,
                [playlistId]
            );
        } catch (error) {
            console.error('Failed to get recent items:', error);
            return [];
        }
    }

    async dbSearchContent(playlistId: string, searchTerm: string, types: string[]): Promise<any[]> {
        if (!this.db) return [];
        try {
            const typeList = types.map((_, i) => `$${i + 3}`).join(', ');
            return await this.db.select<any[]>(
                `SELECT c.* FROM content c
                 INNER JOIN categories cat ON c.category_id = cat.id
                 WHERE cat.playlist_id = $1 
                 AND c.title LIKE $2
                 AND c.type IN (${typeList})`,
                [playlistId, `%${searchTerm}%`, ...types]
            );
        } catch (error) {
            console.error('Failed to search content:', error);
            return [];
        }
    }

    async getLocalIpAddresses(): Promise<string[]> {
        try {
            const result = await invoke<{ ipv4: string | null; ipv6: string | null }>('get_local_ip_addresses');
            const addresses: string[] = [];
            if (result.ipv4) addresses.push(result.ipv4);
            if (result.ipv6) addresses.push(result.ipv6);
            return addresses;
        } catch (error) {
            console.error('Failed to get local IP addresses:', error);
            return [];
        }
    }

    // File operations
    async openPlaylistFromFile(): Promise<any> {
        try {
            const selected = await open({
                multiple: false,
                filters: [{ name: 'Playlists', extensions: ['m3u', 'm3u8', 'txt'] }],
            });
            
            if (selected && typeof selected === 'string') {
                const content = await readTextFile(selected);
                return {
                    filePath: selected,
                    content,
                };
            }
            return null;
        } catch (error) {
            console.error('Failed to open playlist from file:', error);
            return null;
        }
    }

    async saveFileDialog(defaultPath: string, filters?: { name: string; extensions: string[] }[]): Promise<string | null> {
        try {
            const filePath = await save({
                defaultPath,
                filters,
            });
            return filePath || null;
        } catch (error) {
            console.error('Failed to save file dialog:', error);
            return null;
        }
    }

    async writeFile(filePath: string, content: string): Promise<{ success: boolean }> {
        try {
            await writeTextFile(filePath, content);
            return { success: true };
        } catch (error) {
            console.error('Failed to write file:', error);
            return { success: false };
        }
    }

    // EPG operations
    async fetchEpg(urls: string[]): Promise<{ success: boolean; message?: string }> {
        try {
            await invoke('fetch_epg', { urls });
            return { success: true };
        } catch (error: any) {
            console.error('Failed to fetch EPG:', error);
            return { success: false, message: error.message };
        }
    }

    async searchEpgPrograms(searchTerm: string, limit?: number): Promise<any[]> {
        try {
            return await invoke('search_epg_programs', { searchTerm, limit });
        } catch (error) {
            console.error('Failed to search EPG programs:', error);
            return [];
        }
    }

    async clearEpgData(): Promise<{ success: boolean }> {
        try {
            await invoke('clear_all_epg');
            return { success: true };
        } catch (error) {
            console.error('Failed to clear EPG data:', error);
            return { success: false };
        }
    }
}
