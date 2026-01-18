import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface MpvProcess {
    id: number;
    url: string;
    start_time: number;
    last_known_time: number | null;
    thumbnail?: string;
    title: string;
}

@Injectable({
    providedIn: 'root',
})
export class MpvPlayerService {
    private activeProcessesSubject = new BehaviorSubject<MpvProcess[]>([]);
    public activeProcesses$ = this.activeProcessesSubject.asObservable();

    constructor() {
        if (!window.__TAURI__) {
            return;
        }
        this.initializeEventListeners();
        this.loadActiveProcesses();
    }

    private async initializeEventListeners() {
        try {
            const { listen } = await import('@tauri-apps/api/event');
            
            // Listen for new processes
            await listen('mpv-process-added', (event: any) => {
                const newProcess = event.payload as MpvProcess;
                if (newProcess) {
                    const currentProcesses = this.activeProcessesSubject.value;
                    this.activeProcessesSubject.next([
                        ...currentProcesses,
                        newProcess,
                    ]);
                }
            });

            // Listen for removed processes
            await listen('mpv-process-removed', (event: any) => {
                const removedProcess = event.payload as MpvProcess;
                if (removedProcess) {
                    const currentProcesses = this.activeProcessesSubject.value;
                    this.activeProcessesSubject.next(
                        currentProcesses.filter((p) => p.id !== removedProcess.id)
                    );
                }
            });
        } catch (error) {
            console.error('Failed to initialize MPV event listeners:', error);
        }
    }

    private async loadActiveProcesses() {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const processes = await invoke<MpvProcess[]>(
                'get_active_mpv_processes'
            );
            this.activeProcessesSubject.next(processes);
        } catch (error) {
            console.error('Failed to load active MPV processes:', error);
        }
    }

    async playStream(processId: number): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('mpv_play', { processId });
    }

    async pauseStream(processId: number): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('mpv_pause', { processId });
    }

    async closeStream(processId: number): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('close_mpv_process', { processId });
    }
}
