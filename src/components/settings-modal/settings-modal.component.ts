
import { Component, ChangeDetectionStrategy, input, output, inject, signal, computed, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { StorageService } from '../../services/storage.service';
import { SpeechService, VOICE_RANGES, VoiceSetting, baseLang, voiceSetting } from '../../services/speech.service';
import { SearchCacheService, MAX_SEARCH_CACHE_SIZE } from '../../services/search-cache.service';
import { TranscriptStoreService } from '../../services/transcript-store.service';
import { ConfirmationModalComponent } from '../confirmation-modal/confirmation-modal.component';
import { APP_VERSION } from '../../utils/version';

@Component({
  selector: 'app-settings-modal',
  standalone: true,
  imports: [CommonModule, ConfirmationModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-modal.component.html'
})
export class SettingsModalComponent {
  private storageService = inject(StorageService);
  private speech = inject(SpeechService);
  searchCache = inject(SearchCacheService);
  transcripts = inject(TranscriptStoreService);
  readonly maxSearchCacheSize = MAX_SEARCH_CACHE_SIZE;
  readonly version = APP_VERSION;

  isOpen = input.required<boolean>();
  currentLanguage = input.required<string>();
  availableLanguages = input.required<{code: string, name: string}[]>();
  importStatusMessage = input<string | null>(null);
  canInstall = input<boolean>(false);

  close = output<void>();
  languageChange = output<string>();
  exportData = output<void>();
  triggerImport = output<void>();
  importData = output<File>();
  clearImportStatus = output<void>();
  installPwa = output<void>();

  /** What the user wants to delete, not confirmed yet. */
  deleting = signal<'transcripts' | 'cache' | null>(null);

  storageStats = signal({ kb: '0.00', mb: '0.00', bytes: 0 });

  backupTranscripts = signal(this.storageService.getAppSettings()?.backupTranscripts ?? false);

  /** Saved reading voice (`voiceURI`); empty means automatic. */
  voiceURI = signal(this.storageService.getAppSettings()?.voiceURI ?? '');
  /** Saved reading language; empty means the one of each text. */
  voiceLanguage = signal(this.storageService.getAppSettings()?.voiceLanguage ?? '');
  /** Language whose voices are offered: the reading one, or else the one of the AI responses. */
  private spokenLanguage = computed(() => this.voiceLanguage() || this.currentLanguage());
  readonly voiceSliders: { name: VoiceSetting; label: string; step: number }[] = [
    { name: 'voiceRate', label: 'Speed', step: 0.1 },
    { name: 'voicePitch', label: 'Pitch', step: 0.1 },
    { name: 'voiceVolume', label: 'Volume', step: 0.05 }
  ];
  readonly voiceRanges = VOICE_RANGES;
  voiceValues = signal(this.savedVoiceValues());
  /** Browser voices that speak the reading language (first one wins on a repeated voiceURI). */
  languageVoices = computed(() => {
    const base = baseLang(this.spokenLanguage());
    const seen = new Set<string>();
    return this.speech.voices().filter(v => {
      if (baseLang(v.lang) !== base || seen.has(v.voiceURI)) return false;
      seen.add(v.voiceURI);
      return true;
    });
  });
  /**
   * The saved voice if it is listed for the reading language, else '' (automatic). The saved
   * value itself is kept, as the voices may not have loaded yet.
   */
  selectedVoiceURI = computed(() => {
    const saved = this.voiceURI();
    return this.languageVoices().some(v => v.voiceURI === saved) ? saved : '';
  });
  /** Show each voice's region only when the list mixes several (e.g. es-ES and es-MX). */
  showVoiceLang = computed(() => new Set(this.languageVoices().map(v => v.lang)).size > 1);

  /** Option text: name, plus region (if several) and "online" for remote voices, e.g. "Google español (es-ES, online)". */
  voiceLabel(voice: SpeechSynthesisVoice): string {
    const details = [this.showVoiceLang() ? voice.lang : '', voice.localService ? '' : 'online'].filter(Boolean);
    return details.length ? `${voice.name} (${details.join(', ')})` : voice.name;
  }
  /** Whether the voice preview is playing (the test button then stops it). */
  previewing = computed(() => this.speech.isPreviewing());

  constructor() {
    effect(() => {
      // Re-calculate when modal is open.
      const isOpen = this.isOpen();
      const status = this.importStatusMessage();
      
      if (isOpen) {
        this.storageStats.set(this.storageService.getStorageUsage());
        this.transcripts.refreshUsage();
      } else {
        this.speech.stopPreview();
      }
    });
  }

  /** Emits the new language, also used to read unless there is one for the voice. */
  onLanguageChange(event: Event) {
    const select = event.target as HTMLSelectElement;
    this.speech.stopPreview();
    if (!this.voiceLanguage()) this.resetVoiceUnless(select.value);
    this.languageChange.emit(select.value);
  }

  /** Saves the reading language ('' = the one of each text). */
  onVoiceLanguageChange(event: Event) {
    this.speech.stopPreview();
    this.voiceLanguage.set((event.target as HTMLSelectElement).value);
    this.storageService.saveAppSettings({ voiceLanguage: this.voiceLanguage() || undefined });
    this.resetVoiceUnless(this.spokenLanguage());
  }

  /** Saves the speed, the pitch or the volume, used from the next reading on. */
  onVoiceSliderInput(name: VoiceSetting, event: Event) {
    this.speech.stopPreview();
    this.storageService.saveAppSettings({ [name]: Number((event.target as HTMLInputElement).value) });
    this.voiceValues.set(this.savedVoiceValues());
  }

  voiceValueLabel(name: VoiceSetting): string {
    const value = this.voiceValues()[name];
    return name === 'voiceVolume' ? `${Math.round(value * 100)}%` : name === 'voiceRate' ? `${value.toFixed(1)}×` : value.toFixed(1);
  }

  /** Saves the voice picked in the select ('' = automatic). */
  onVoiceChange(event: Event) {
    this.speech.stopPreview();
    this.setVoice((event.target as HTMLSelectElement).value);
  }

  /** Test voice button: reads a short phrase with the selected voice, or stops the running preview. */
  previewVoice() {
    if (this.previewing()) this.speech.stopPreview();
    else this.speech.previewVoice(this.selectedVoiceURI(), this.spokenLanguage());
  }

  /** A saved voice only makes sense for its own language: back to automatic if it isn't `language`. */
  private resetVoiceUnless(language: string) {
    const voice = this.speech.voices().find(v => v.voiceURI === this.voiceURI());
    if (this.voiceURI() && (!voice || baseLang(voice.lang) !== baseLang(language))) this.setVoice('');
  }

  private savedVoiceValues(): Record<VoiceSetting, number> {
    const settings = this.storageService.getAppSettings();
    return {
      voiceRate: voiceSetting(settings, 'voiceRate'),
      voicePitch: voiceSetting(settings, 'voicePitch'),
      voiceVolume: voiceSetting(settings, 'voiceVolume')
    };
  }

  /** Updates and persists the reading voice; '' removes it from the settings. */
  private setVoice(voiceURI: string) {
    this.voiceURI.set(voiceURI);
    this.storageService.saveAppSettings({ voiceURI: voiceURI || undefined });
  }

  onSearchCacheSizeChange(event: Event) {
    const input = event.target as HTMLInputElement;
    this.searchCache.setMaxSearches(Number(input.value));
    input.value = String(this.searchCache.maxSearches());
    this.storageStats.set(this.storageService.getStorageUsage());
  }

  onBackupTranscriptsChange(event: Event) {
    this.backupTranscripts.set((event.target as HTMLInputElement).checked);
    this.storageService.saveAppSettings({ backupTranscripts: this.backupTranscripts() });
  }

  clearSearchCache() {
    this.searchCache.clear();
    this.storageStats.set(this.storageService.getStorageUsage());
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.importData.emit(input.files[0]);
      input.value = ''; // Reset
    }
  }
}
