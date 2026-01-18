/**
 * Database service for Tauri desktop app
 * Uses tauri-plugin-sql for SQLite database operations
 */

import { Injectable } from '@angular/core';
import { PlaylistMeta } from 'shared-interfaces';

export interface XCategoryFromDb {
    id: number;
    name: string;
    playlist_id: string;
    type: 'movies' | 'live' | 'series';
    xtream_id: number;
    hidden: boolean;
}

export interface XtreamContent {
    id: number;
    category_id: number;
    title: string;
    rating: string;
    added: string;
    poster_url: string;
    xtream_id: number;
    type: string;
    added_at?: string;
    viewed_at?: string;
}

export interface XtreamPlaylist {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    type: string;
}

export interface GlobalSearchResult extends XtreamContent {
    playlist_id: string;
    playlist_name: string;
}

export interface GlobalRecentItem extends XtreamContent {
    playlist_id: string;
    playlist_name: string;
    viewed_at: string;
}

@Injectable({
    providedIn: 'root',
})
export class DatabaseService {
    private db: any = null;

    private async getDb(): Promise<any> {
        if (this.db) return this.db;
        if (!window.__TAURI__) {
            throw new Error('Tauri not available');
        }
        const Database = await import('@tauri-apps/plugin-sql');
        this.db = await Database.default.load('sqlite:iptvnator.db');
        return this.db;
    }

    /**
     * Delete a playlist and all its related data
     */
    async deletePlaylist(playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute('DELETE FROM favorites WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM recently_viewed WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM content WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM categories WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM playlists WHERE id = ?', [playlistId]);
            return true;
        } catch (error) {
            console.error('Error deleting playlist:', error);
            return false;
        }
    }

    /**
     * Delete all content and categories for an Xtream playlist (for refresh)
     */
    async deleteXtreamPlaylistContent(playlistId: string): Promise<{
        success: boolean;
        favoritedXtreamIds: number[];
        recentlyViewedXtreamIds: { xtreamId: number; viewedAt: string }[];
        hiddenCategories: { xtreamId: number; type: string }[];
    }> {
        try {
            const db = await this.getDb();
            
            // Get favorites before deleting
            const favorites: any[] = await db.select(
                `SELECT c.xtream_id FROM favorites f 
                 JOIN content c ON f.content_id = c.id 
                 WHERE f.playlist_id = ?`,
                [playlistId]
            );
            const favoritedXtreamIds = favorites.map((f) => f.xtream_id);

            // Get recently viewed before deleting
            const recentlyViewed: any[] = await db.select(
                `SELECT c.xtream_id, r.viewed_at FROM recently_viewed r 
                 JOIN content c ON r.content_id = c.id 
                 WHERE r.playlist_id = ?`,
                [playlistId]
            );
            const recentlyViewedXtreamIds = recentlyViewed.map((r) => ({
                xtreamId: r.xtream_id,
                viewedAt: r.viewed_at
            }));

            // Get hidden categories
            const hidden: any[] = await db.select(
                'SELECT xtream_id, type FROM categories WHERE playlist_id = ? AND hidden = 1',
                [playlistId]
            );
            const hiddenCategories = hidden.map((h) => ({
                xtreamId: h.xtream_id,
                type: h.type
            }));

            // Delete content and categories
            await db.execute('DELETE FROM favorites WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM recently_viewed WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM content WHERE playlist_id = ?', [playlistId]);
            await db.execute('DELETE FROM categories WHERE playlist_id = ?', [playlistId]);

            return { success: true, favoritedXtreamIds, recentlyViewedXtreamIds, hiddenCategories };
        } catch (error) {
            console.error('Error deleting xtream content:', error);
            return { success: false, favoritedXtreamIds: [], recentlyViewedXtreamIds: [], hiddenCategories: [] };
        }
    }

    /**
     * Restore favorites and recently viewed items after Xtream refresh
     */
    async restoreXtreamUserData(
        playlistId: string,
        favoritedXtreamIds: number[],
        recentlyViewedXtreamIds: { xtreamId: number; viewedAt: string }[]
    ): Promise<void> {
        const db = await this.getDb();
        
        // Restore favorites
        for (const xtreamId of favoritedXtreamIds) {
            const content: any[] = await db.select(
                'SELECT id FROM content WHERE playlist_id = ? AND xtream_id = ?',
                [playlistId, xtreamId]
            );
            if (content.length > 0) {
                await db.execute(
                    'INSERT OR IGNORE INTO favorites (content_id, playlist_id, added_at) VALUES (?, ?, ?)',
                    [content[0].id, playlistId, new Date().toISOString()]
                );
            }
        }

        // Restore recently viewed
        for (const item of recentlyViewedXtreamIds) {
            const content: any[] = await db.select(
                'SELECT id FROM content WHERE playlist_id = ? AND xtream_id = ?',
                [playlistId, item.xtreamId]
            );
            if (content.length > 0) {
                await db.execute(
                    'INSERT OR IGNORE INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, ?, ?)',
                    [content[0].id, playlistId, item.viewedAt]
                );
            }
        }
    }

    /**
     * Update playlist basic info
     */
    async updateXtreamPlaylist(playlist: any): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute('UPDATE playlists SET name = ? WHERE id = ?', [playlist.name, playlist.id]);
            return true;
        } catch (error) {
            console.error('Error updating playlist:', error);
            return false;
        }
    }

    /**
     * Update playlist details including credentials
     */
    async updateXtreamPlaylistDetails(playlist: {
        id: string;
        title?: string;
        username?: string;
        password?: string;
        serverUrl?: string;
        updateDate?: number;
    }): Promise<boolean> {
        try {
            const db = await this.getDb();
            const updates: string[] = [];
            const values: any[] = [];

            if (playlist.title) {
                updates.push('name = ?');
                values.push(playlist.title);
            }
            if (playlist.username) {
                updates.push('username = ?');
                values.push(playlist.username);
            }
            if (playlist.password) {
                updates.push('password = ?');
                values.push(playlist.password);
            }
            if (playlist.serverUrl) {
                updates.push('server_url = ?');
                values.push(playlist.serverUrl);
            }
            if (playlist.updateDate !== undefined) {
                updates.push('updated_at = ?');
                values.push(new Date(playlist.updateDate).toISOString());
            }

            if (updates.length > 0) {
                values.push(playlist.id);
                await db.execute(`UPDATE playlists SET ${updates.join(', ')} WHERE id = ?`, values);
            }
            return true;
        } catch (error) {
            console.error('Error updating playlist details:', error);
            return false;
        }
    }

    /**
     * Check if categories exist
     */
    async hasXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<boolean> {
        const db = await this.getDb();
        const result: any[] = await db.select(
            'SELECT COUNT(*) as count FROM categories WHERE playlist_id = ? AND type = ?',
            [playlistId, type]
        );
        return result[0]?.count > 0;
    }

    /**
     * Get categories for a playlist (visible only)
     */
    async getXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        const db = await this.getDb();
        return await db.select(
            'SELECT * FROM categories WHERE playlist_id = ? AND type = ? AND hidden = 0',
            [playlistId, type]
        ) as XCategoryFromDb[];
    }

    /**
     * Save categories in bulk
     */
    async saveXtreamCategories(
        playlistId: string,
        categories: any[],
        type: 'live' | 'movies' | 'series',
        hiddenCategoryXtreamIds?: number[]
    ): Promise<void> {
        const db = await this.getDb();
        const hiddenSet = new Set(hiddenCategoryXtreamIds || []);

        for (const cat of categories) {
            const hidden = hiddenSet.has(cat.category_id) ? 1 : 0;
            await db.execute(
                `INSERT OR REPLACE INTO categories (playlist_id, name, type, xtream_id, hidden) 
                 VALUES (?, ?, ?, ?, ?)`,
                [playlistId, cat.category_name, type, cat.category_id, hidden]
            );
        }
    }

    /**
     * Get all categories for a playlist (including hidden)
     */
    async getAllXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        const db = await this.getDb();
        return await db.select(
            'SELECT * FROM categories WHERE playlist_id = ? AND type = ?',
            [playlistId, type]
        ) as XCategoryFromDb[];
    }

    /**
     * Update category visibility
     */
    async updateCategoryVisibility(
        categoryIds: number[],
        hidden: boolean
    ): Promise<boolean> {
        try {
            const db = await this.getDb();
            const placeholders = categoryIds.map(() => '?').join(',');
            await db.execute(
                `UPDATE categories SET hidden = ? WHERE id IN (${placeholders})`,
                [hidden ? 1 : 0, ...categoryIds]
            );
            return true;
        } catch (error) {
            console.error('Error updating category visibility:', error);
            return false;
        }
    }

    /**
     * Check if content exists
     */
    async hasXtreamContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean> {
        const db = await this.getDb();
        const result: any[] = await db.select(
            'SELECT COUNT(*) as count FROM content WHERE playlist_id = ? AND type = ?',
            [playlistId, type]
        );
        return result[0]?.count > 0;
    }

    /**
     * Get content for a playlist
     */
    async getXtreamContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<XtreamContent[]> {
        const db = await this.getDb();
        return await db.select(
            'SELECT * FROM content WHERE playlist_id = ? AND type = ?',
            [playlistId, type]
        ) as XtreamContent[];
    }

    /**
     * Save content in bulk
     */
    async saveXtreamContent(
        playlistId: string,
        streams: any[],
        type: 'live' | 'movie' | 'series',
        _onProgress?: (count: number) => void
    ): Promise<number> {
        const db = await this.getDb();
        let count = 0;

        for (const stream of streams) {
            await db.execute(
                `INSERT OR REPLACE INTO content 
                 (playlist_id, category_id, title, rating, added, poster_url, xtream_id, type, added_at) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    playlistId,
                    stream.category_id,
                    stream.name || stream.title,
                    stream.rating || '',
                    stream.added || '',
                    stream.stream_icon || stream.cover || '',
                    stream.stream_id || stream.series_id,
                    type,
                    new Date().toISOString()
                ]
            );
            count++;
        }
        return count;
    }

    /**
     * Search content within a playlist
     */
    async searchXtreamContent(
        playlistId: string,
        searchTerm: string,
        types: string[]
    ): Promise<XtreamContent[]> {
        const db = await this.getDb();
        const typePlaceholders = types.map(() => '?').join(',');
        return await db.select(
            `SELECT * FROM content 
             WHERE playlist_id = ? AND type IN (${typePlaceholders}) AND title LIKE ? 
             LIMIT 100`,
            [playlistId, ...types, `%${searchTerm}%`]
        ) as XtreamContent[];
    }

    /**
     * Global search across all playlists
     */
    async globalSearchContent(
        searchTerm: string,
        types: string[]
    ): Promise<GlobalSearchResult[]> {
        const db = await this.getDb();
        const typePlaceholders = types.map(() => '?').join(',');
        return await db.select(
            `SELECT c.*, p.id as playlist_id, p.name as playlist_name 
             FROM content c 
             JOIN playlists p ON c.playlist_id = p.id 
             WHERE c.type IN (${typePlaceholders}) AND c.title LIKE ? 
             LIMIT 100`,
            [...types, `%${searchTerm}%`]
        ) as GlobalSearchResult[];
    }

    /**
     * Get recently viewed items
     */
    async getGlobalRecentlyViewed(): Promise<GlobalRecentItem[]> {
        try {
            const db = await this.getDb();
            return await db.select(
                `SELECT c.*, r.viewed_at, p.id as playlist_id, p.name as playlist_name 
                 FROM recently_viewed r 
                 JOIN content c ON r.content_id = c.id 
                 JOIN playlists p ON r.playlist_id = p.id 
                 ORDER BY r.viewed_at DESC 
                 LIMIT 50`
            ) as GlobalRecentItem[];
        } catch (error) {
            console.error('Error getting recently viewed:', error);
            return [];
        }
    }

    /**
     * Clear recently viewed items
     */
    async clearGlobalRecentlyViewed(): Promise<void> {
        const db = await this.getDb();
        await db.execute('DELETE FROM recently_viewed');
    }

    /**
     * Get playlist by ID
     */
    async getPlaylistById(playlistId: string): Promise<XtreamPlaylist | null> {
        const db = await this.getDb();
        const result: any[] = await db.select('SELECT * FROM playlists WHERE id = ?', [playlistId]);
        if (result.length === 0) return null;
        const p = result[0];
        return {
            id: p.id,
            name: p.name,
            serverUrl: p.server_url,
            username: p.username,
            password: p.password,
            type: p.type
        };
    }

    /**
     * Create a new playlist
     */
    async createPlaylist(playlist: PlaylistMeta): Promise<void> {
        const db = await this.getDb();
        await db.execute(
            `INSERT INTO playlists (id, name, server_url, username, password, type, created_at) 
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                playlist._id,
                playlist.title,
                playlist.serverUrl || '',
                playlist.username || '',
                playlist.password || '',
                'xtream',
                new Date().toISOString()
            ]
        );
    }

    /**
     * Add content to favorites
     */
    async addToFavorites(contentId: number, playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute(
                'INSERT OR IGNORE INTO favorites (content_id, playlist_id, added_at) VALUES (?, ?, ?)',
                [contentId, playlistId, new Date().toISOString()]
            );
            return true;
        } catch (error) {
            console.error('Error adding to favorites:', error);
            return false;
        }
    }

    /**
     * Remove content from favorites
     */
    async removeFromFavorites(contentId: number, playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute(
                'DELETE FROM favorites WHERE content_id = ? AND playlist_id = ?',
                [contentId, playlistId]
            );
            return true;
        } catch (error) {
            console.error('Error removing from favorites:', error);
            return false;
        }
    }

    /**
     * Check if content is favorited
     */
    async isFavorite(contentId: number, playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            const result: any[] = await db.select(
                'SELECT COUNT(*) as count FROM favorites WHERE content_id = ? AND playlist_id = ?',
                [contentId, playlistId]
            );
            return result[0]?.count > 0;
        } catch (error) {
            console.error('Error checking favorite:', error);
            return false;
        }
    }

    /**
     * Get all favorites for a playlist
     */
    async getFavorites(playlistId: string): Promise<XtreamContent[]> {
        try {
            const db = await this.getDb();
            return await db.select(
                `SELECT c.*, f.added_at FROM favorites f 
                 JOIN content c ON f.content_id = c.id 
                 WHERE f.playlist_id = ?`,
                [playlistId]
            ) as XtreamContent[];
        } catch (error) {
            console.error('Error getting favorites:', error);
            return [];
        }
    }

    /**
     * Get recently viewed items for a specific playlist
     */
    async getRecentItems(playlistId: string): Promise<XtreamContent[]> {
        try {
            const db = await this.getDb();
            return await db.select(
                `SELECT c.*, r.viewed_at FROM recently_viewed r 
                 JOIN content c ON r.content_id = c.id 
                 WHERE r.playlist_id = ? 
                 ORDER BY r.viewed_at DESC 
                 LIMIT 20`,
                [playlistId]
            ) as XtreamContent[];
        } catch (error) {
            console.error('Error getting recent items:', error);
            return [];
        }
    }

    /**
     * Add item to recently viewed
     */
    async addRecentItem(contentId: number, playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            // Delete if exists, then insert (to update viewed_at)
            await db.execute(
                'DELETE FROM recently_viewed WHERE content_id = ? AND playlist_id = ?',
                [contentId, playlistId]
            );
            await db.execute(
                'INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, ?, ?)',
                [contentId, playlistId, new Date().toISOString()]
            );
            return true;
        } catch (error) {
            console.error('Error adding recent item:', error);
            return false;
        }
    }

    /**
     * Clear recently viewed for a specific playlist
     */
    async clearPlaylistRecentItems(playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute('DELETE FROM recently_viewed WHERE playlist_id = ?', [playlistId]);
            return true;
        } catch (error) {
            console.error('Error clearing playlist recent items:', error);
            return false;
        }
    }

    /**
     * Remove specific item from recently viewed
     */
    async removeRecentItem(contentId: number, playlistId: string): Promise<boolean> {
        try {
            const db = await this.getDb();
            await db.execute(
                'DELETE FROM recently_viewed WHERE content_id = ? AND playlist_id = ?',
                [contentId, playlistId]
            );
            return true;
        } catch (error) {
            console.error('Error removing recent item:', error);
            return false;
        }
    }

    /**
     * Get content by xtream ID
     */
    async getContentByXtreamId(
        xtreamId: number,
        playlistId: string
    ): Promise<XtreamContent | null> {
        try {
            const db = await this.getDb();
            const result: XtreamContent[] = await db.select(
                'SELECT * FROM content WHERE xtream_id = ? AND playlist_id = ?',
                [xtreamId, playlistId]
            );
            return result.length > 0 ? result[0] : null;
        } catch (error) {
            console.error('Error getting content by xtream ID:', error);
            return null;
        }
    }
}
