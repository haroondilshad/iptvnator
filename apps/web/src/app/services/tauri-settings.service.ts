import { Injectable } from '@angular/core';
import { LazyStore } from '@tauri-apps/plugin-store';

/**
 * Service for managing settings persistence using Tauri's plugin-store
 * This is used when running in Tauri environment for settings that need
 * to persist across app restarts (like window bounds, player paths, etc.)
 */
@Injectable({
    providedIn: 'root',
})
export class TauriSettingsService {
    private store: LazyStore | null = null;
    private initPromise: Promise<void> | null = null;

    constructor() {
        if (window.__TAURI__) {
            this.initPromise = this.initialize();
        }
    }

    private async initialize(): Promise<void> {
        try {
            this.store = new LazyStore('settings.json');
        } catch (error) {
            console.error('Failed to initialize Tauri store:', error);
        }
    }

    private async ensureInitialized(): Promise<boolean> {
        if (!window.__TAURI__) return false;
        if (this.initPromise) {
            await this.initPromise;
        }
        return this.store !== null;
    }

    // Window bounds persistence
    async getWindowBounds(): Promise<{ x: number; y: number; width: number; height: number } | null> {
        if (!(await this.ensureInitialized())) return null;
        try {
            return await this.store!.get('windowBounds');
        } catch (error) {
            console.error('Failed to get window bounds:', error);
            return null;
        }
    }

    async setWindowBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.set('windowBounds', bounds);
        } catch (error) {
            console.error('Failed to set window bounds:', error);
        }
    }

    // Player paths
    async getMpvPlayerPath(): Promise<string | null> {
        if (!(await this.ensureInitialized())) return null;
        try {
            return await this.store!.get('mpvPlayerPath');
        } catch (error) {
            console.error('Failed to get MPV player path:', error);
            return null;
        }
    }

    async setMpvPlayerPath(path: string): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.set('mpvPlayerPath', path);
        } catch (error) {
            console.error('Failed to set MPV player path:', error);
        }
    }

    async getVlcPlayerPath(): Promise<string | null> {
        if (!(await this.ensureInitialized())) return null;
        try {
            return await this.store!.get('vlcPlayerPath');
        } catch (error) {
            console.error('Failed to get VLC player path:', error);
            return null;
        }
    }

    async setVlcPlayerPath(path: string): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.set('vlcPlayerPath', path);
        } catch (error) {
            console.error('Failed to set VLC player path:', error);
        }
    }

    // MPV reuse instance
    async getMpvReuseInstance(): Promise<boolean> {
        if (!(await this.ensureInitialized())) return false;
        try {
            return (await this.store!.get('mpvReuseInstance')) ?? false;
        } catch (error) {
            console.error('Failed to get MPV reuse instance:', error);
            return false;
        }
    }

    async setMpvReuseInstance(reuse: boolean): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.set('mpvReuseInstance', reuse);
        } catch (error) {
            console.error('Failed to set MPV reuse instance:', error);
        }
    }

    // Generic get/set for any setting
    async get<T>(key: string): Promise<T | null> {
        if (!(await this.ensureInitialized())) return null;
        try {
            return await this.store!.get(key);
        } catch (error) {
            console.error(`Failed to get setting '${key}':`, error);
            return null;
        }
    }

    async set<T>(key: string, value: T): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.set(key, value);
        } catch (error) {
            console.error(`Failed to set setting '${key}':`, error);
        }
    }

    async delete(key: string): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.delete(key);
        } catch (error) {
            console.error(`Failed to delete setting '${key}':`, error);
        }
    }

    async save(): Promise<void> {
        if (!(await this.ensureInitialized())) return;
        try {
            await this.store!.save();
        } catch (error) {
            console.error('Failed to save store:', error);
        }
    }
}
