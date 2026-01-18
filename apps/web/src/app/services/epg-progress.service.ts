import { Injectable, signal, computed, NgZone, inject } from '@angular/core';

export interface EpgImportProgress {
    url: string;
    status: 'queued' | 'loading' | 'complete' | 'error';
    stats?: { totalChannels: number; totalPrograms: number };
    error?: string;
    queuePosition?: number;
}

// Tauri EPG progress event types
interface TauriEpgProgressEvent {
    event: 'started' | 'downloading' | 'parsing' | 'channelsParsed' | 'programsParsed' | 'completed' | 'error';
    data: {
        url?: string;
        totalUrls?: number;
        current?: number;
        total?: number;
        count?: number;
        channels?: number;
        programs?: number;
        message?: string;
    };
}

/**
 * Service to track EPG import progress across multiple sources.
 * Uses signals for reactive state management.
 * Uses Tauri event system for progress updates.
 */
@Injectable({ providedIn: 'root' })
export class EpgProgressService {
    private _imports = signal<Map<string, EpgImportProgress>>(new Map());
    private _initialized = false;
    private readonly ngZone = inject(NgZone);

    /** All current import progress entries */
    readonly imports = computed(() => Array.from(this._imports().values()));

    /** Whether any imports are currently loading */
    readonly hasActiveImports = computed(() =>
        this.imports().some((i) => i.status === 'loading')
    );

    /** Count of active imports */
    readonly activeCount = computed(() =>
        this.imports().filter((i) => i.status === 'loading').length
    );

    /** Queued imports waiting to be processed */
    readonly queuedImports = computed(() =>
        this.imports()
            .filter((i) => i.status === 'queued')
            .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
    );

    /** Count of queued imports */
    readonly queuedCount = computed(() => this.queuedImports().length);

    /** Whether the panel should be visible */
    readonly isVisible = computed(() => this.imports().length > 0);

    constructor() {
        this.initializeListener();
    }

    private async initializeListener(): Promise<void> {
        if (this._initialized) return;
        this._initialized = true;

        // Listen for EPG progress updates from Tauri
        if (window.__TAURI__) {
            try {
                const { listen } = await import('@tauri-apps/api/event');
                listen<TauriEpgProgressEvent>('epg-progress', (event) => {
                    this.ngZone.run(() => {
                        this.handleTauriEpgProgress(event.payload);
                    });
                });
            } catch (error) {
                console.error('Failed to setup Tauri EPG progress listener:', error);
            }
        }
    }

    private handleTauriEpgProgress(event: TauriEpgProgressEvent): void {
        const url = event.data.url || '';
        
        switch (event.event) {
            case 'started':
            case 'downloading':
            case 'parsing':
                this.updateProgress({
                    url,
                    status: 'loading',
                    queuePosition: event.data.current,
                });
                break;
            case 'completed':
                this.updateProgress({
                    url,
                    status: 'complete',
                    stats: {
                        totalChannels: event.data.channels || 0,
                        totalPrograms: event.data.programs || 0,
                    },
                });
                break;
            case 'error':
                this.updateProgress({
                    url,
                    status: 'error',
                    error: event.data.message,
                });
                break;
        }
    }

    private updateProgress(progress: EpgImportProgress): void {
        this._imports.update((current) => {
            const updated = new Map(current);
            updated.set(progress.url, progress);
            return updated;
        });

        // Auto-remove completed/error entries after delay
        if (progress.status === 'complete' || progress.status === 'error') {
            setTimeout(() => this.removeImport(progress.url), 5000);
        }
    }

    private removeImport(url: string): void {
        this._imports.update((current) => {
            const updated = new Map(current);
            updated.delete(url);
            return updated;
        });
    }

    /** Manually dismiss an import notification */
    dismiss(url: string): void {
        this.removeImport(url);
    }

    /** Dismiss all notifications */
    dismissAll(): void {
        this._imports.set(new Map());
    }
}
