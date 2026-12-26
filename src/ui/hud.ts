import type { SimState } from '../sim/types';
import type { InputManager } from './input';
import { loadAudioSettings } from '../audio/audio';

export interface HudCallbacks {
  onStartNewRun: () => void;
  onContinueRun: () => void;
  onReturnToTitle: () => void;
  onVolumesChange: (master: number, music: number, sfx: number, muted: boolean) => void;
  onSensitivityChange: (sens: number) => void;
  onReducedMotionChange: (reduced: boolean) => void;
  onQualityChange: (q: 'auto' | 'high' | 'mobile') => void;
  onAdvanceDialogue: () => void;
  onPauseChanged: (paused: boolean) => void;
  onUiSound?: (kind: 'ui_click' | 'ui_hover' | 'ui_confirm' | 'ui_back') => void;
}

export const DEATH_FADE_MAX_ALPHA = 0.94;
const DEATH_FADE_IN_RATE = DEATH_FADE_MAX_ALPHA / 0.4;
const DEATH_FADE_OUT_RATE = DEATH_FADE_MAX_ALPHA / 0.35;

/** GW-G18: Smoothly ramps the death-respawn veil 0 -> 0.94 (~0.40 s) while dead and 0.94 -> 0 (~0.35 s) on respawn. */
export function stepDeathFadeAlpha(current: number, dead: boolean, dt: number): number {
  const step = Math.max(0, dt);
  if (dead) {
    return Math.min(DEATH_FADE_MAX_ALPHA, current + DEATH_FADE_IN_RATE * step);
  }
  return Math.max(0, current - DEATH_FADE_OUT_RATE * step);
}

/** GW-G18: Hide contextual action prompts while dead, in dialogue, or in a modal. */
export function shouldSuppressContextualPrompt(
  state: { activeDialogue: SimState['activeDialogue']; player: { dead: boolean } },
  activeModal: string,
): boolean {
  return Boolean(state.player.dead || state.activeDialogue || activeModal !== 'none');
}

export class HudController {
  private root: HTMLElement;
  private isTitle = true;
  private hasSave = false;
  private activeModal: 'none' | 'options' | 'controls' | 'inventory' | 'ending' = 'none';
  private confirmingReturn = false;

  private masterVol = 0.8;
  private musicVol = 0.7;
  private sfxVol = 0.85;
  private muted = false;
  private lastHoverBtn: Element | null = null;
  private sensitivity = 1.0;
  private reducedMotion = false;
  private quality: 'auto' | 'high' | 'mobile' = 'auto';

  private zoneCardTimer = 0;
  private toastEl!: HTMLElement;
  private toastTimer = 0;

  private titleEl!: HTMLElement;
  private hudTopEl!: HTMLElement;
  private pipsEl!: HTMLElement;
  private resEl!: HTMLElement;
  private chainEl!: HTMLElement;
  private desktopAbilitiesEl!: HTMLElement;
  private zoneCardEl!: HTMLElement;
  private bossBarWrap!: HTMLElement;
  private bossBarName!: HTMLElement;
  private bossBarPhase!: HTMLElement;
  private bossBarFill!: HTMLElement;
  private glyphEl!: HTMLButtonElement;
  private dialogueEl!: HTMLElement;
  private modalHost!: HTMLElement;
  private touchControlsEl!: HTMLElement;
  private deathFadeEl!: HTMLElement;
  private deathFadeAlpha = 0;
  private lastState: SimState | null = null;

  constructor(
    root: HTMLElement,
    private input: InputManager,
    private cb: HudCallbacks,
  ) {
    this.root = root;
    // AUD-R1-04: restore persisted audio mix (glasswake_audio_v1) before any UI renders.
    const saved = loadAudioSettings();
    this.masterVol = saved.master;
    this.musicVol = saved.music;
    this.sfxVol = saved.sfx;
    this.muted = saved.muted;
    this.buildStaticDom();
    this.installHoverSounds();
  }

  private installHoverSounds(): void {
    // AUD-R1-05: ui_hover on button hover/focus (audio layer applies unlock + cooldown).
    const hover = (e: Event) => {
      const t = e.target as Element | null;
      const btn = t && typeof t.closest === 'function' ? t.closest('button, select') : null;
      if (!btn) return;
      if (e.type === 'pointerover') {
        const from = (e as PointerEvent).relatedTarget as Node | null;
        if (from && btn.contains(from)) return;
      }
      if (btn === this.lastHoverBtn) return;
      this.lastHoverBtn = btn;
      this.cb.onUiSound?.('ui_hover');
    };
    this.root.addEventListener('pointerover', hover);
    this.root.addEventListener('focusin', hover);
    this.root.addEventListener('pointerout', (e) => {
      const to = (e as PointerEvent).relatedTarget as Node | null;
      if (this.lastHoverBtn && (!to || !this.lastHoverBtn.contains(to))) this.lastHoverBtn = null;
    });
  }

  private buildStaticDom(): void {
    this.root.innerHTML = '';

    // 1. Mobile Portrait Turn-Phone Slate (Painted hud-turn-phone.png!)
    const portrait = document.createElement('div');
    portrait.className = 'portrait-slate';
    portrait.innerHTML =
      '<img src="./assets/ui/hud-turn-phone.png" alt="Turn your phone sideways" loading="lazy" />' +
      '<p>Rotate your device to landscape to begin your run across the Meridian Weirs.</p>';
    this.root.appendChild(portrait);

    // 2. Title Screen Overlay (Painted title-crest.webp!)
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'title-overlay';
    this.root.appendChild(this.titleEl);

    // 3. Minimal Painted Gameplay Top HUD (NO bare Title button!)
    this.hudTopEl = document.createElement('div');
    this.hudTopEl.className = 'hud-top';
    this.hudTopEl.style.display = 'none';
    this.hudTopEl.innerHTML =
      '<div class="vitals-panel">' +
      '  <div class="pip-row" id="gw-pips"></div>' +
      '  <div class="resonance-wrap" id="gw-res"></div>' +
      '  <div class="chain-badge" id="gw-chain" style="display:none"></div>' +
      '</div>' +
      '<div class="hud-top-right">' +
      '  <button class="hud-icon-btn" id="gw-btn-inv" title="Satchel (Tab)" aria-label="Satchel"><img src="./assets/ui/hud-satchel.png" alt="Satchel" class="hud-satchel-img" /></button>' +
      '  <button class="hud-icon-btn" id="gw-btn-opt" title="Options (Esc)" aria-label="Options">⚙</button>' +
      '</div>';
    this.root.appendChild(this.hudTopEl);

    this.pipsEl = this.hudTopEl.querySelector('#gw-pips')!;
    this.resEl = this.hudTopEl.querySelector('#gw-res')!;
    this.chainEl = this.hudTopEl.querySelector('#gw-chain')!;

    this.hudTopEl.querySelector('#gw-btn-inv')!.addEventListener('click', () => {
      this.cb.onUiSound?.('ui_click');
      this.toggleInventory();
    });
    this.hudTopEl.querySelector('#gw-btn-opt')!.addEventListener('click', () => {
      this.cb.onUiSound?.('ui_click');
      this.openOptions();
    });

    // 4. Desktop Painted Ability Medallions (bottom-right)
    this.desktopAbilitiesEl = document.createElement('div');
    this.desktopAbilitiesEl.className = 'desktop-abilities';
    this.desktopAbilitiesEl.style.display = 'none';
    this.desktopAbilitiesEl.innerHTML =
      '<div class="ability-medallion" id="ab-vault" title="Snap-Vault"><img src="./assets/ui/hud-ability-vault.png" alt="Vault" /><span class="ab-key">LMB</span></div>' +
      '<div class="ability-medallion" id="ab-surge" title="Surge Dash"><img src="./assets/ui/hud-ability-surge.png" alt="Surge" /><span class="ab-key">SHF</span></div>' +
      '<div class="ability-medallion" id="ab-deflect" title="Perfect Deflect"><img src="./assets/ui/hud-ability-deflect.png" alt="Deflect" /><span class="ab-key">RMB</span></div>' +
      '<div class="ability-medallion" id="ab-mend" title="Mend (Hold)"><img src="./assets/ui/hud-ability-mend.png" alt="Mend" /><span class="ab-key">Q</span></div>';
    this.root.appendChild(this.desktopAbilitiesEl);

    // 5. Zone Title Card
    this.zoneCardEl = document.createElement('div');
    this.zoneCardEl.className = 'zone-card';
    this.root.appendChild(this.zoneCardEl);

    // 6. Boss Health Bar
    this.bossBarWrap = document.createElement('div');
    this.bossBarWrap.className = 'boss-bar-wrap';
    this.bossBarWrap.style.display = 'none';
    this.bossBarWrap.innerHTML =
      '<div class="boss-bar-header"><span id="gw-boss-name"></span><span id="gw-boss-phase"></span></div>' +
      '<div class="boss-bar-track"><div class="boss-bar-fill" id="gw-boss-fill"></div></div>';
    this.root.appendChild(this.bossBarWrap);
    this.bossBarName = this.bossBarWrap.querySelector('#gw-boss-name')!;
    this.bossBarPhase = this.bossBarWrap.querySelector('#gw-boss-phase')!;
    this.bossBarFill = this.bossBarWrap.querySelector('#gw-boss-fill')!;

    // 7. Wordless First-Need Glyph Prompt
    this.glyphEl = document.createElement('button');
    this.glyphEl.type = 'button';
    this.glyphEl.id = 'gw-interact-btn';
    this.glyphEl.className = 'glyph-prompt interact-glyph';
    this.glyphEl.style.display = 'none';
    this.glyphEl.addEventListener('click', () => {
      this.cb.onUiSound?.('ui_click');
      this.input.triggerTouchAction('interact');
    });
    this.root.appendChild(this.glyphEl);

    // 8. Dry 1-3 Line Dialogue Box
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'dialogue-box';
    this.dialogueEl.style.display = 'none';
    this.dialogueEl.addEventListener('click', () => this.cb.onAdvanceDialogue());
    this.root.appendChild(this.dialogueEl);

    // 9. Mobile Landscape Touch Controls (Painted Ability Medallions!)
    this.touchControlsEl = document.createElement('div');
    this.deathFadeEl = document.createElement('div');
    this.deathFadeEl.setAttribute('aria-hidden', 'true');
    this.deathFadeEl.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:40;display:none;opacity:0;' +
      'background:radial-gradient(circle at 50% 45%, rgba(16,28,36,0.92), rgba(8,14,20,1));';
    this.root.appendChild(this.deathFadeEl);
    this.touchControlsEl.className = 'touch-controls';
    this.touchControlsEl.innerHTML =
      '<div class="touch-stick-zone" id="gw-stick"><div class="touch-stick-knob" id="gw-knob"></div></div>' +
      '<div class="touch-arc">' +
      '  <button class="touch-btn tb-attack" id="tb-attack"><img src="./assets/ui/hud-ability-vault.png" alt="Strike" /><span>STRIKE</span></button>' +
      '  <button class="touch-btn tb-jump" id="tb-jump"><span>JUMP</span></button>' +
      '  <button class="touch-btn tb-surge" id="tb-surge"><img src="./assets/ui/hud-ability-surge.png" alt="Surge" /></button>' +
      '  <button class="touch-btn tb-deflect" id="tb-deflect"><img src="./assets/ui/hud-ability-deflect.png" alt="Parry" /></button>' +
      '  <button class="touch-btn tb-mend" id="tb-mend"><img src="./assets/ui/hud-ability-mend.png" alt="Mend" /></button>' +
      '</div>';
    this.root.appendChild(this.touchControlsEl);
    this.wireTouchControls();

    // 10. Modal Host
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    this.toastEl.style.display = 'none';
    this.root.appendChild(this.toastEl);

    this.modalHost = document.createElement('div');
    this.root.appendChild(this.modalHost);

    this.renderTitleScreen();
  }

  private wireTouchControls(): void {
    const stick = this.touchControlsEl.querySelector('#gw-stick') as HTMLElement;
    const knob = this.touchControlsEl.querySelector('#gw-knob') as HTMLElement;
    let stickId: number | null = null;

    const updateStick = (clientX: number, clientY: number) => {
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = rect.width * 0.38;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
      this.input.setTouchStick(dx / maxR, -dy / maxR);
    };

    stick.addEventListener('pointerdown', (e) => {
      stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === stickId) updateStick(e.clientX, e.clientY);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      knob.style.transform = 'translate(-50%, -50%)';
      this.input.setTouchStick(0, 0);
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    const bindTap = (id: string, action: 'attack' | 'surge' | 'deflect') => {
      this.touchControlsEl.querySelector(id)!.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.input.triggerTouchAction(action);
      });
    };
    bindTap('#tb-attack', 'attack');
    bindTap('#tb-surge', 'surge');
    bindTap('#tb-deflect', 'deflect');

    const jumpBtn = this.touchControlsEl.querySelector('#tb-jump')!;
    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.input.triggerTouchAction('jump');
      this.input.setTouchHeld('jump', true);
    });
    jumpBtn.addEventListener('pointerup', () => this.input.setTouchHeld('jump', false));
    jumpBtn.addEventListener('pointercancel', () => this.input.setTouchHeld('jump', false));

    const mendBtn = this.touchControlsEl.querySelector('#tb-mend')!;
    mendBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.input.setTouchHeld('mend', true);
    });
    mendBtn.addEventListener('pointerup', () => this.input.setTouchHeld('mend', false));
    mendBtn.addEventListener('pointercancel', () => this.input.setTouchHeld('mend', false));
  }

  public setTitleMode(isTitle: boolean, hasSave: boolean): void {
    this.isTitle = isTitle;
    if (isTitle) {
      this.deathFadeAlpha = 0;
      if (this.deathFadeEl) {
        this.deathFadeEl.style.opacity = '0';
        this.deathFadeEl.style.display = 'none';
      }
    }
    this.hasSave = hasSave;
    this.activeModal = 'none';
    this.confirmingReturn = false;
    this.modalHost.innerHTML = '';
    this.titleEl.style.display = isTitle ? 'flex' : 'none';
    this.hudTopEl.style.display = isTitle ? 'none' : 'flex';
    const isMobileNow = window.innerWidth <= 920;
    this.desktopAbilitiesEl.style.display = isTitle || isMobileNow ? 'none' : 'flex';
    if (isTitle) {
      this.zoneCardTimer = 0;
      this.zoneCardEl.classList.remove('visible');
      this.zoneCardEl.style.display = 'none';
      this.zoneCardEl.textContent = '';
      this.bossBarWrap.style.display = 'none';
      this.glyphEl.style.display = 'none';
      this.dialogueEl.style.display = 'none';
      this.touchControlsEl.classList.remove('active');
      this.renderTitleScreen();
    }
    this.cb.onPauseChanged(false);
  }

  private renderTitleScreen(): void {
    this.titleEl.innerHTML =
      '<div class="title-brand">' +
      '  <picture>' +
      '    <source srcset="./assets/ui/title-crest.webp" type="image/webp" />' +
      '    <img class="title-crest-img" src="./assets/ui/title-crest.png" alt="GLASSWAKE" />' +
      '  </picture>' +
      '  <p class="title-hook">Sprint, snap-vault, and parry across the tilted brass piers and glass aqueducts of a drained salt-sea observatory.</p>' +
      '  <div class="title-actions">' +
      (this.hasSave ? '    <button class="btn btn-primary" id="gw-continue">Continue Run</button>' : '') +
      '    <button class="btn ' + (this.hasSave ? '' : 'btn-primary') + '" id="gw-start">Start Run</button>' +
      '    <button class="btn" id="gw-title-opt">Options</button>' +
      '    <button class="btn" id="gw-title-ctrl">Controls</button>' +
      '  </div>' +
      '</div>' +
      '<div class="title-footer">WASD + Mouse · Gamepad · Mobile Landscape Touch</div>';

    const cont = this.titleEl.querySelector('#gw-continue');
    if (cont) cont.addEventListener('click', () => { this.cb.onUiSound?.('ui_confirm'); this.cb.onContinueRun(); });
    this.titleEl.querySelector('#gw-start')!.addEventListener('click', () => { this.cb.onUiSound?.('ui_confirm'); this.cb.onStartNewRun(); });
    this.titleEl.querySelector('#gw-title-opt')!.addEventListener('click', () => { this.cb.onUiSound?.('ui_click'); this.openOptions(); });
    this.titleEl.querySelector('#gw-title-ctrl')!.addEventListener('click', () => { this.cb.onUiSound?.('ui_click'); this.openControls(); });
  }

  public showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.style.display = 'block';
    this.toastEl.classList.add('visible');
    this.toastTimer = 4.2;
  }

  public showZoneCard(title: string, subtitle: string): void {
    this.zoneCardTimer = 3.2;
    this.zoneCardEl.style.display = '';
    this.zoneCardEl.innerHTML = '<h2>' + title + '</h2><p>' + subtitle + '</p>';
    this.zoneCardEl.classList.add('visible');
  }

  public isPaused(): boolean {
    return !this.isTitle && this.activeModal !== 'none';
  }

  public togglePause(): void {
    if (this.isTitle) {
      if (this.activeModal !== 'none') this.closeModal();
      return;
    }
    if (this.activeModal === 'options') this.closeModal();
    else this.openOptions();
  }

  public toggleInventory(state?: SimState): void {
    if (this.isTitle) return;
    if (this.activeModal === 'inventory') {
      this.closeModal();
    } else {
      this.activeModal = 'inventory';
      this.renderInventoryModal(state);
      this.cb.onPauseChanged(true);
    }
  }

  public openOptions(): void {
    this.activeModal = 'options';
    this.confirmingReturn = false;
    this.renderOptionsModal();
    this.cb.onPauseChanged(!this.isTitle);
  }

  public openControls(): void {
    this.activeModal = 'controls';
    this.modalHost.innerHTML =
      '<div class="modal-backdrop">' +
      '  <div class="modal-card">' +
      '    <h3>CONTROLS</h3>' +
      '    <div class="opt-row"><span>Move</span><span>WASD / Arrows / Left Stick</span></div>' +
      '    <div class="opt-row"><span>Jump / Air-Jump</span><span>Space / Gamepad A</span></div>' +
      '    <div class="opt-row"><span>Surge (Burst Dash)</span><span>Shift / Gamepad B</span></div>' +
      '    <div class="opt-row"><span>Strike / Air Snap-Vault</span><span>Left Click / J / Gamepad X</span></div>' +
      '    <div class="opt-row"><span>Perfect Deflect (Gold)</span><span>Right Click / K / LB</span></div>' +
      '    <div class="opt-row"><span>Mend (Hold · 3 Resonance)</span><span>Q / Gamepad Y</span></div>' +
      '    <div class="opt-row"><span>Camera Orbit</span><span>Alt+Drag / Middle-Drag / Touch Drag / Right Stick</span></div>' +
      '    <div class="opt-row"><span>Talk / Inspect</span><span>E / Tap / Gamepad Y or LT</span></div>' +
      '    <div class="opt-row"><span>Inventory / Pause</span><span>Tab · Esc</span></div>' +
      '    <div class="modal-actions"><button class="btn btn-primary" id="gw-close-modal">Close</button></div>' +
      '  </div>' +
      '</div>';
    this.modalHost.querySelector('#gw-close-modal')!.addEventListener('click', () => { this.cb.onUiSound?.('ui_back'); this.closeModal(); });
  }

  private renderOptionsModal(): void {
    const returnBlock = this.isTitle
      ? ''
      : this.confirmingReturn
        ? '<div class="confirm-box">' +
          '  <p><strong>Return to Title?</strong> Your progress is saved at your last lit Beacon, and the current encounter will reset.</p>' +
          '  <div class="modal-actions">' +
          '    <button class="btn btn-primary" id="gw-cancel-ret">Cancel</button>' +
          '    <button class="btn btn-danger" id="gw-confirm-ret">Return to Title</button>' +
          '  </div>' +
          '</div>'
        : '<div class="modal-actions" style="justify-content:space-between;border-top:1px solid rgba(142,176,194,0.2);padding-top:12px;">' +
          '  <button class="btn btn-danger" id="gw-ask-ret">Return to Title</button>' +
          '  <button class="btn btn-primary" id="gw-close-modal">Resume</button>' +
          '</div>';

    const titleFooter = this.isTitle
      ? '<div class="modal-actions"><button class="btn btn-primary" id="gw-close-modal">Close</button></div>'
      : '';

    this.modalHost.innerHTML =
      '<div class="modal-backdrop">' +
      '  <div class="modal-card">' +
      '    <h3>' + (this.isTitle ? 'OPTIONS' : 'PAUSED · OPTIONS') + '</h3>' +
      '    <div class="opt-row"><label>Master Volume</label><span style="display:inline-flex;align-items:center;gap:8px;"><input type="range" id="opt-master" min="0" max="1" step="0.05" value="' + this.masterVol + '" /><label for="opt-mute" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;font-size:12px;cursor:pointer;" title="Mute Audio"><input type="checkbox" id="opt-mute" ' + (this.muted ? 'checked' : '') + ' style="margin:0;accent-color:var(--amber);" />Mute</label></span></div>' +
      '    <div class="opt-row"><label>Music Volume</label><input type="range" id="opt-music" min="0" max="1" step="0.05" value="' + this.musicVol + '" /></div>' +
      '    <div class="opt-row"><label>SFX Volume</label><input type="range" id="opt-sfx" min="0" max="1" step="0.05" value="' + this.sfxVol + '" /></div>' +
      '    <div class="opt-row"><label>Camera Sensitivity</label><input type="range" id="opt-sens" min="0.4" max="2.0" step="0.1" value="' + this.sensitivity + '" /></div>' +
      '    <div class="opt-row"><label>Reduced Motion</label><input type="checkbox" id="opt-motion" ' + (this.reducedMotion ? 'checked' : '') + ' /></div>' +
      '    <div class="opt-row"><label>Graphics Quality</label><select id="opt-qual">' +
      '      <option value="auto" ' + (this.quality === 'auto' ? 'selected' : '') + '>Auto</option>' +
      '      <option value="high" ' + (this.quality === 'high' ? 'selected' : '') + '>High (Selective Bloom)</option>' +
      '      <option value="mobile" ' + (this.quality === 'mobile' ? 'selected' : '') + '>Mobile / Fast</option>' +
      '    </select></div>' +
      returnBlock +
      titleFooter +
      '  </div>' +
      '</div>';

    const syncVol = () => {
      this.masterVol = Number((this.modalHost.querySelector('#opt-master') as HTMLInputElement).value);
      this.musicVol = Number((this.modalHost.querySelector('#opt-music') as HTMLInputElement).value);
      this.sfxVol = Number((this.modalHost.querySelector('#opt-sfx') as HTMLInputElement).value);
      this.cb.onVolumesChange(this.masterVol, this.musicVol, this.sfxVol, this.muted);
    };
    this.modalHost.querySelector('#opt-mute')!.addEventListener('change', (e) => {
      this.muted = (e.target as HTMLInputElement).checked;
      this.cb.onUiSound?.('ui_click');
      syncVol();
    });
    this.modalHost.querySelector('#opt-master')!.addEventListener('input', syncVol);
    this.modalHost.querySelector('#opt-music')!.addEventListener('input', syncVol);
    this.modalHost.querySelector('#opt-sfx')!.addEventListener('input', syncVol);
    this.modalHost.querySelector('#opt-sens')!.addEventListener('input', (e) => {
      this.sensitivity = Number((e.target as HTMLInputElement).value);
      this.cb.onSensitivityChange(this.sensitivity);
    });
    this.modalHost.querySelector('#opt-motion')!.addEventListener('change', (e) => {
      this.reducedMotion = (e.target as HTMLInputElement).checked;
      this.cb.onReducedMotionChange(this.reducedMotion);
    });
    this.modalHost.querySelector('#opt-qual')!.addEventListener('change', (e) => {
      this.quality = (e.target as HTMLSelectElement).value as 'auto' | 'high' | 'mobile';
      this.cb.onQualityChange(this.quality);
    });

    const closeBtn = this.modalHost.querySelector('#gw-close-modal');
    if (closeBtn) closeBtn.addEventListener('click', () => { this.cb.onUiSound?.('ui_back'); this.closeModal(); });

    const askRet = this.modalHost.querySelector('#gw-ask-ret');
    if (askRet) {
      askRet.addEventListener('click', () => {
        this.cb.onUiSound?.('ui_click');
        this.confirmingReturn = true;
        this.renderOptionsModal();
      });
    }
    const cancelRet = this.modalHost.querySelector('#gw-cancel-ret');
    if (cancelRet) {
      cancelRet.addEventListener('click', () => {
        this.cb.onUiSound?.('ui_back');
        this.confirmingReturn = false;
        this.renderOptionsModal();
      });
    }
    const confirmRet = this.modalHost.querySelector('#gw-confirm-ret');
    if (confirmRet) {
      confirmRet.addEventListener('click', () => {
        this.cb.onUiSound?.('ui_confirm');
        this.confirmingReturn = false;
        this.closeModal();
        this.cb.onReturnToTitle();
      });
    }
  }

  private renderInventoryModal(state?: SimState): void {
    const s = state ?? this.lastState;
    const collected = s ? s.loreItems.filter((i) => i.collected) : [];
    const listHtml =
      collected.length === 0
        ? '<p style="font-size:13px;color:var(--ink-muted)">No items recovered yet. Explore the Dry Slipway and Aqueduct.</p>'
        : collected
            .map((item) => '<div class="lore-item-card"><h4>' + item.name + '</h4><p>' + item.description + '</p></div>')
            .join('');

    this.modalHost.innerHTML =
      '<div class="modal-backdrop">' +
      '  <div class="modal-card">' +
      '    <h3>COURIER SATCHEL</h3>' +
      listHtml +
      '    <div class="modal-actions"><button class="btn btn-primary" id="gw-close-modal">Close</button></div>' +
      '  </div>' +
      '</div>';
    this.modalHost.querySelector('#gw-close-modal')!.addEventListener('click', () => { this.cb.onUiSound?.('ui_back'); this.closeModal(); });
  }

  public showSeaReturnsEnding(): void {
    if (this.activeModal === 'ending') return;
    if (this.lastState) this.lastState.endingShown = true;
    this.activeModal = 'ending';
    this.modalHost.innerHTML =
      '<div class="modal-backdrop">' +
      '  <div class="modal-card">' +
      '    <h3>THE SEA RETURNS</h3>' +
      '    <p style="font-size:14px;line-height:1.55;color:var(--ink)">The three sluice-pins give way with a single bronze chord. Thirty years of held-back tide roll down the dry chalk piers, filling an empty harbor that finally gets to rest.</p>' +
      '    <div class="modal-actions">' +
      '      <button class="btn" id="gw-keep-exploring">Keep Exploring</button>' +
      '      <button class="btn btn-primary" id="gw-end-title">Return to Title</button>' +
      '    </div>' +
      '  </div>' +
      '</div>';
    this.modalHost.querySelector('#gw-keep-exploring')!.addEventListener('click', () => this.closeModal());
    this.modalHost.querySelector('#gw-end-title')!.addEventListener('click', () => {
      this.closeModal();
      this.cb.onReturnToTitle();
    });
  }

  public closeModal(): void {
    this.activeModal = 'none';
    this.confirmingReturn = false;
    this.modalHost.innerHTML = '';
    this.cb.onPauseChanged(false);
  }

  public update(state: SimState, dt: number, nearestNpc: { name: string } | null): void {
    this.lastState = state;
    if (this.isTitle) return;

    const showTouch = window.innerWidth <= 920 && window.innerWidth > window.innerHeight;
    this.touchControlsEl.classList.toggle('active', showTouch && !this.isTitle && this.activeModal === 'none' && !state.activeDialogue);
    this.touchControlsEl.classList.toggle('dialogue-open', Boolean(state.activeDialogue));
    this.desktopAbilitiesEl.style.display = showTouch ? 'none' : 'flex';

    if (this.zoneCardTimer > 0) {
      this.zoneCardTimer -= dt;
      if (this.zoneCardTimer <= 0) this.zoneCardEl.classList.remove('visible');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
        this.toastEl.style.display = 'none';
      }
    }

    // Painted Glass-Pip Health Meter (full / crack / empty PNGs!)
    const p = state.player;
    let pipsHtml = '';
    for (let i = 0; i < p.maxHp; i++) {
      const src =
        i < p.hp
          ? p.hurtFlash > 0 && i === p.hp - 1
            ? './assets/ui/hud-glass-pip-crack.png'
            : './assets/ui/hud-glass-pip-full.png'
          : './assets/ui/hud-glass-pip-empty.png';
      pipsHtml += '<img class="glass-pip-img" src="' + src + '" alt="Health" />';
    }
    this.pipsEl.innerHTML = pipsHtml;

    // Painted 9-Segment Resonance Arc
    let resHtml = '<img class="res-arc-icon" src="./assets/ui/hud-resonance-arc.png" alt="Resonance" />';
    for (let i = 0; i < p.maxResonance; i++) {
      const src = i < p.resonance ? './assets/ui/hud-resonance-pip-full.png' : './assets/ui/hud-resonance-pip-empty.png';
      resHtml += '<img class="res-pip-img" src="' + src + '" alt="" />';
    }
    this.resEl.innerHTML = resHtml;

    // Desktop ability cooldown highlights
    const abSurge = this.desktopAbilitiesEl.querySelector('#ab-surge');
    if (abSurge) abSurge.classList.toggle('cooldown', !p.surgeAvailable);
    const abMend = this.desktopAbilitiesEl.querySelector('#ab-mend');
    if (abMend) abMend.classList.toggle('cooldown', p.resonance < 3 || p.hp >= p.maxHp);

    if (p.airChainCount > 0) {
      this.chainEl.style.display = 'block';
      this.chainEl.textContent = 'AIR CHAIN ×' + p.airChainCount;
    } else {
      this.chainEl.style.display = 'none';
    }

    if (state.boss.active && !state.boss.defeated) {
      this.bossBarWrap.style.display = 'block';
      this.bossBarName.textContent = state.boss.name;
      this.bossBarPhase.textContent = 'PHASE ' + state.boss.phase + ' / 3';
      this.bossBarFill.style.width = Math.max(0, (state.boss.hp / state.boss.maxHp) * 100).toFixed(1) + '%';
    } else {
      this.bossBarWrap.style.display = 'none';
    }

    if (state.activeDialogue) {
      const line = state.activeDialogue.lines[state.activeDialogue.index] ?? '';
      this.dialogueEl.style.display = 'block';
      this.dialogueEl.innerHTML =
        '<div class="dialogue-speaker">' + state.activeDialogue.speaker + '</div>' +
        '<div class="dialogue-text">' + line + '</div>' +
        '<div class="dialogue-hint">' + (showTouch || this.input.mode === 'touch' ? 'Tap to continue' : 'Press E or click to continue') + '</div>';
    } else {
      this.dialogueEl.style.display = 'none';
    }

    // GW-G18: Smooth death-respawn veil fade (0 -> 0.94 over ~0.4 s while dead, 0.94 -> 0 over ~0.35 s on respawn)
    this.deathFadeAlpha = stepDeathFadeAlpha(this.deathFadeAlpha, p.dead, dt);
    if (this.deathFadeAlpha > 0.004) {
      this.deathFadeEl.style.display = 'block';
      this.deathFadeEl.style.opacity = this.deathFadeAlpha.toFixed(3);
    } else {
      this.deathFadeEl.style.display = 'none';
      this.deathFadeEl.style.opacity = '0';
    }

    const isTouch = showTouch || this.input.mode === 'touch';
    if (shouldSuppressContextualPrompt(state, this.activeModal)) {
      this.glyphEl.style.display = 'none';
      this.glyphEl.innerHTML = '';
    } else if (nearestNpc) {
      this.glyphEl.style.display = 'flex';
      this.glyphEl.innerHTML = '<span class="glyph-key">' + (isTouch ? 'TAP' : 'E') + '</span><span>' + nearestNpc.name + '</span>';
    } else {
      let glyphHtml = '';
      const nearCurtain = state.curtains.some((c) => !c.shattered && c.zone === state.zone && Math.hypot(c.x - p.x, c.z - p.z) < 7);
      const nearWindup = state.enemies.some((e) => e.alive && e.zone === state.zone && e.telegraph !== 'none' && Math.hypot(e.x - p.x, e.z - p.z) < 12);
      const nearEnemy = state.enemies.some((e) => e.alive && e.zone === state.zone && Math.hypot(e.x - p.x, e.z - p.z) < 10);

      if (nearCurtain) {
        glyphHtml = isTouch
          ? '<span class="glyph-key">SURGE</span><span>Shatter Salt-Glass</span>'
          : '<span class="glyph-key">SHIFT</span><span>Surge through Salt-Glass</span>';
      } else if (!p.dead && p.hp < p.maxHp && p.resonance >= 3) {
        glyphHtml = isTouch
          ? '<span class="glyph-key">HOLD MEND</span><span>Restore Glass Pip</span>'
          : '<span class="glyph-key">HOLD Q</span><span>Mend Glass Pip</span>';
      } else if (nearWindup && !state.onboarding.deflected) {
        glyphHtml = isTouch
          ? '<span class="glyph-key">DEFLECT</span><span>Parry Gold · Dodge Red</span>'
          : '<span class="glyph-key">RMB / K</span><span>Deflect Gold · Dodge Red</span>';
      } else if (nearEnemy && !state.onboarding.attacked) {
        glyphHtml = isTouch
          ? '<span class="glyph-key">STRIKE</span><span>3-Hit Blade Combo</span>'
          : '<span class="glyph-key">LMB / J</span><span>Strike Blade Combo</span>';
      } else if (state.zone === 1) {
        if (!state.onboarding.moved) {
          glyphHtml = isTouch
            ? '<span class="glyph-key">STICK</span><span>Move</span>'
            : '<span class="glyph-key">WASD</span><span>Move</span>';
        } else if (!state.onboarding.surged && p.z < -8) {
          glyphHtml = isTouch
            ? '<span class="glyph-key">SURGE</span><span>Burst Dash</span>'
            : '<span class="glyph-key">SHIFT</span><span>Surge Dash</span>';
        } else if (!state.onboarding.snapVaulted && p.z < -20) {
          glyphHtml = isTouch
            ? '<span class="glyph-key">JUMP</span> + <span class="glyph-key">STRIKE</span><span>Snap-Vault off Bell</span>'
            : '<span class="glyph-key">SPACE</span> + <span class="glyph-key">CLICK</span><span>Snap-Vault off Bell</span>';
        }
      }
      if (glyphHtml) {
        this.glyphEl.style.display = 'flex';
        this.glyphEl.innerHTML = glyphHtml;
      } else {
        this.glyphEl.style.display = 'none';
      }
    }

    if (state.flags.seaReturned && !state.endingShown && state.endingTimer > 2.2) {
      this.showSeaReturnsEnding();
    }
  }
}
