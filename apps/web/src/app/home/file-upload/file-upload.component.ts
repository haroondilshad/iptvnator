import { Component, EventEmitter, inject, Output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistActions } from 'm3u-state';
import { DragDropFileUploadDirective } from './drag-drop-file-upload.directive';

@Component({
    imports: [DragDropFileUploadDirective, MatIconModule, TranslatePipe],
    selector: 'app-file-upload',
    templateUrl: './file-upload.component.html',
    styleUrls: ['./file-upload.component.scss'],
})
export class FileUploadComponent {
    @Output() fileSelected = new EventEmitter<{
        uploadEvent: Event;
        file: File;
    }>();
    @Output() fileRejected = new EventEmitter<string>();
    @Output() addClicked = new EventEmitter<void>();
    @Output() closeDialog = new EventEmitter<void>();

    private readonly store = inject(Store);

    private isDesktop = !!window.__TAURI__;

    allowedContentTypes = [
        'application/mpegurl',
        'application/x-mpegurl',
        'application/octet-stream',
        'application/vnd.apple.mpegurl',
        'application/vnd.apple.mpegurl.audio',
        'audio/x-mpegurl',
        'audio/mpegurl',
    ];

    async openDialog(fileField: HTMLInputElement) {
        if (this.isDesktop) {
            try {
                const { open } = await import('@tauri-apps/plugin-dialog');
                const { readTextFile } = await import('@tauri-apps/plugin-fs');
                const { invoke } = await import('@tauri-apps/api/core');
                
                const filePath = await open({
                    multiple: false,
                    filters: [{ name: 'Playlist', extensions: ['m3u', 'm3u8'] }]
                });
                
                if (filePath && typeof filePath === 'string') {
                    const content = await readTextFile(filePath);
                    const fileName = filePath.split('/').pop() || 'playlist.m3u';
                    const playlistObject = await invoke<any>('parse_playlist', { 
                        content, 
                        filePath, 
                        title: fileName 
                    });
                    
                    if (playlistObject) {
                        console.log('Received playlist from Tauri:', playlistObject);
                        this.store.dispatch(
                            PlaylistActions.addPlaylist({ playlist: playlistObject })
                        );
                    }
                }
            } catch (error) {
                console.error('Error opening file:', error);
            }
            this.closeDialog.emit();
        } else {
            fileField.click();
        }
    }

    upload(fileList: FileList) {
        if (this.isDesktop) return;

        if (!this.allowedContentTypes.includes(fileList[0].type)) {
            this.fileRejected.emit(fileList[0].name);
            return;
        }
        const fileReader = new FileReader();
        fileReader.onload = (uploadEvent) =>
            this.fileSelected.emit({
                uploadEvent,
                file: fileList[0],
            });
        fileReader.readAsText(fileList[0]);
        this.addClicked.emit();
    }
}
