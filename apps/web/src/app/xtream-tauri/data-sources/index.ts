import { inject, Provider } from '@angular/core';
import { TauriXtreamDataSource } from './tauri-xtream-data-source';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';
import { IXtreamDataSource, XTREAM_DATA_SOURCE } from './xtream-data-source.interface';

// Re-export all types and interfaces
export * from './xtream-data-source.interface';
export { TauriXtreamDataSource } from './tauri-xtream-data-source';
export { PwaXtreamDataSource } from './pwa-xtream-data-source';

/**
 * Factory function that returns the appropriate data source based on environment.
 * - Tauri: Uses DatabaseService for DB-first caching (via tauri-plugin-sql)
 * - PWA: Uses API-only with in-memory caching and localStorage for user data
 */
export function xtreamDataSourceFactory(): IXtreamDataSource {
    // Check if we're in Tauri environment - check multiple markers
    const isTauri = typeof window !== 'undefined' && 
        !!(window.__TAURI__ || (window as any).__TAURI_INTERNALS__ || (window as any).__TAURI_IPC__);
    
    if (isTauri) {
        return inject(TauriXtreamDataSource);
    }

    // Default to PWA implementation
    return inject(PwaXtreamDataSource);
}

/**
 * Provider for the Xtream data source.
 * Add this to your app providers to enable the data source abstraction.
 */
export function provideXtreamDataSource(): Provider[] {
    return [
        TauriXtreamDataSource,
        PwaXtreamDataSource,
        {
            provide: XTREAM_DATA_SOURCE,
            useFactory: xtreamDataSourceFactory,
        },
    ];
}
