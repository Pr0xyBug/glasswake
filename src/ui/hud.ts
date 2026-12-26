import type { SimState } from '../sim/types';
import type { InputManager } from './input';

export interface HudCallbacks {
  onStartNewRun: () => void;
  onContinueRun: () => void;
  onReturnToTitle: () => void;
  onVolumesChange: (master: number, music: number, sfx: number) => void;
  onSensitivityChange: (sens: number) => void;
  onReducedMotionChange: (reduced: boolean) => void;
  onQualityChange: (q: 'auto' | 'high' | 'mobile') => void;
  onAdvanceDialogue: () => void;
  onPauseChanged: (paused: boolean) => void;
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
  private sensitivity = 1.0;
  private reducedMotion = false;
  private quality: 'auto' | 'high' | 'mobile' = 'auto';

  private zoneCardTimer = 0;
  private zoneCardTitle = '';
  private zoneCardSub = '';

  // Cached DOM refs for fast per-frame HUD updates
  private titleEl!: HTMLElement;
  private hudTopEl!: HTMLElement;
  private pipsEl!: HTMLElement;
  private resEl!: HTMLElement;
  private chainEl!: HTMLElement;
  private zoneCardEl!: HTMLElement;
  private bossBarWrap!: HTMLElement;
  private bossBarName!: HTMLElement;
  private bossBarPhase!: HTMLElement;
  private bossBarFill!: HTMLElement;
  private glyphEl!: HTMLElement;
  private dialogueEl!: HTMLElement;
  private modalHost!: HTMLElement;
  private touchControlsEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    private input: InputManager,
    private cb: HudCallbacks,
  ) {
    this.root = root;
    this.buildStaticDom();
  }

  private buildStaticDom(): void {
    this.root.innerHTML = '';

    // 1. Portrait Turn-Phone Slate (Mobile Portrait 390x844)
    const portrait = document.createElement('div');
    portrait.className = 'portrait-slate';
    portrait.innerHTML =
      '<div class="slate-icon"></div>' +
      '<h2>TURN YOUR PHONE SIDEWAYS</h2>' +
      '<p>GLASSWAKE is built for landscape action. Rotate your device to begin your run across the Meridian Weirs.</p>';
    this.root.appendChild(portrait);

    // 2. Title Screen Overlay
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'title-overlay';
    this.root.appendChild(this.titleEl);

    // 3. Minimal Gameplay Top HUD (NO bare Title button!)
    this.hudTopEl = document.createElement('div');
    this.hudTopEl.className = 'hud-top';
    this.hudTopEl.style.display = 'none';
    this.hudTopEl.innerHTML =
      '<div class="vitals-panel">' +
      '  <div class="pip-row" id="gw-pips"></div>' +
      '  <div class="resonance-row" id="gw-res"></div>' +
      '  <div class="chain-badge" id="gw-chain" style="display:none"></div>' +
      '</div>' +
      '<div class="hud-top-right">' +
      '  <button class="hud-icon-btn" id="gw-btn-inv" title="Inventory (Tab)" aria-label="Inventory">🎒</button>' +
      '  <button class="hud-icon-btn" id="gw-btn-opt" title="Options (Esc)" aria-label="Options">⚙</button>' +
      '</div>';
    this.root.appendChild(this.hudTopEl);

    this.pipsEl = this.hudTopEl.querySelector('#gw-pips')!;
    this.resEl = this.hudTopEl.querySelector('#gw-res')!;
    this.chainEl = this.hudTopEl.querySelector('#gw-chain')!;

    this.hudTopEl.querySelector('#gw-btn-inv')!.addEventListener('click', () => this.toggleInventory());
    this.hudTopEl.querySelector('#gw-btn-opt')!.addEventListener('click', () => this.openOptions());

    // 4. Zone Title Card
    this.zoneCardEl = document.createElement('div');
    this.zoneCardEl.className = 'zone-card';
    this.root.appendChild(this.zoneCardEl);

    // 5. Boss Health Bar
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

    // 6. Wordless First-Need Glyph Prompt
    this.glyphEl = document.createElement('div');
    this.glyphEl.className = 'glyph-prompt';
    this.glyphEl.style.display = 'none';
    this.root.appendChild(this.glyphEl);

    // 7. Dry 1-3 Line Dialogue Box
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'dialogue-box';
    this.dialogueEl.style.display = 'none';
    this.dialogueEl.addEventListener('click', () => this.cb.onAdvanceDialogue());
    this.root.appendChild(this.dialogueEl);

    // 8. Mobile Landscape Touch Controls
    this.touchControlsEl = document.createElement('div');
    this.touchControlsEl.className = 'touch-controls';
    this.touchControlsEl.innerHTML =
      '<div class="touch-stick-zone" id="gw-stick"><div class="touch-stick-knob" id="gw-knob"></div></div>' +
      '<div class="touch-arc">' +
      '  <button class="touch-btn tb-attack" id="tb-attack">STRIKE</button>' +
      '  <button class="touch-btn tb-jump" id="tb-jump">JUMP</button>' +
      '  <button class="touch-btn tb-surge" id="tb-surge">SURGE</button>' +
      '  <button class="touch-btn tb-deflect" id="tb-deflect">PARRY</button>' +
      '  <button class="touch-btn tb-mend" id="tb-mend">MEND</button>' +
      '</div>';
    this.root.appendChild(this.touchControlsEl);
    this.wireTouchControls();

    // 9. Modal Host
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
    this.hasSave = hasSave;
    this.activeModal = 'none';
    this.confirmingReturn = false;
    this.modalHost.innerHTML = '';
    this.titleEl.style.display = isTitle ? 'flex' : 'none';
    this.hudTopEl.style.display = isTitle ? 'none' : 'flex';
    if (isTitle) {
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
      '  <div class="title-eyebrow">The Meridian Weirs</div>' +
      '  <h1 class="title-crest">GLASSWAKE</h1>' +
      '  <div class="title-rule"></div>' +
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
    if (cont) cont.addEventListener('click', () => this.cb.onContinueRun());
    this.titleEl.querySelector('#gw-start')!.addEventListener('click', () => this.cb.onStartNewRun());
    this.titleEl.querySelector('#gw-title-opt')!.addEventListener('click', () => this.openOptions());
    this.titleEl.querySelector('#gw-title-ctrl')!.addEventListener('click', () => this.openControls());
  }

  public showZoneCard(title: string, subtitle: string): void {
    this.zoneCardTitle = title;
    this.zoneCardSub = subtitle;
    this.zoneCardTimer = 3.2;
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
    if (this.activeModal === 'options') {
      this.closeModal();
    } else {
      this.openOptions();
    }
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

  private lastState: SimState | null = null;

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
      '    <div class="opt-row"><span>Talk / Inspect</span><span>E</span></div>' +
      '    <div class="opt-row"><span>Inventory / Pause</span><span>Tab · Esc</span></div>' +
      '    <div class="modal-actions"><button class="btn btn-primary" id="gw-close-modal">Close</button></div>' +
      '  </div>' +
      '</div>';
    this.modalHost.querySelector('#gw-close-modal')!.addEventListener('click', () => this.closeModal());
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
      '    <div class="opt-row"><label>Master Volume</label><input type="range" id="opt-master" min="0" max="1" step="0.05" value="' + this.masterVol + '" /></div>' +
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
      this.cb.onVolumesChange(this.masterVol, this.musicVol, this.sfxVol);
    };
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
    if (closeBtn) closeBtn.addEventListener('click', () => this.closeModal());

    const askRet = this.modalHost.querySelector('#gw-ask-ret');
    if (askRet) {
      askRet.addEventListener('click', () => {
        this.confirmingReturn = true;
        this.renderOptionsModal();
      });
    }
    const cancelRet = this.modalHost.querySelector('#gw-cancel-ret');
    if (cancelRet) {
      cancelRet.addEventListener('click', () => {
        this.confirmingReturn = false;
        this.renderOptionsModal();
      });
    }
    const confirmRet = this.modalHost.querySelector('#gw-confirm-ret');
    if (confirmRet) {
      confirmRet.addEventListener('click', () => {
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
            .map(
              (item) =>
                '<div class="lore-item-card"><h4>' + item.name + '</h4><p>' + item.description + '</p></div>',
            )
            .join('');

    this.modalHost.innerHTML =
      '<div class="modal-backdrop">' +
      '  <div class="modal-card">' +
      '    <h3>COURIER SATCHEL</h3>' +
      listHtml +
      '    <div class="modal-actions"><button class="btn btn-primary" id="gw-close-modal">Close</button></div>' +
      '  </div>' +
      '</div>';
    this.modalHost.querySelector('#gw-close-modal')!.addEventListener('click', () => this.closeModal());
  }

  public showSeaReturnsEnding(): void {
    if (this.activeModal === 'ending') return;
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

    // Show touch controls on narrow/touch landscape viewports
    const showTouch = window.innerWidth <= 920 && window.innerWidth > window.innerHeight;
    this.touchControlsEl.classList.toggle('active', showTouch && this.activeModal === 'none');

    // Zone title card timer
    if (this.zoneCardTimer > 0) {
      this.zoneCardTimer -= dt;
      if (this.zoneCardTimer <= 0) {
        this.zoneCardEl.classList.remove('visible');
      }
    }

    // Glass-Pip Health Meter (5 pips)
    const p = state.player;
    let pipsHtml = '';
    for (let i = 0; i < p.maxHp; i++) {
      pipsHtml += '<div class="glass-pip ' + (i < p.hp ? 'filled' : '') + '"></div>';
    }
    this.pipsEl.innerHTML = pipsHtml;

    // 9-Segment Resonance Arc
    let resHtml = '';
    for (let i = 0; i < p.maxResonance; i++) {
      resHtml += '<div class="res-seg ' + (i < p.resonance ? 'filled' : '') + '"></div>';
    }
    this.resEl.innerHTML = resHtml;

    // Air-Chain Badge
    if (p.airChainCount > 0) {
      this.chainEl.style.display = 'block';
      this.chainEl.textContent = 'AIR CHAIN ×' + p.airChainCount;
    } else {
      this.chainEl.style.display = 'none';
    }

    // Boss Health Bar (only when Vesper-IX wakes)
    if (state.boss.active && !state.boss.defeated) {
      this.bossBarWrap.style.display = 'block';
      this.bossBarName.textContent = state.boss.name;
      this.bossBarPhase.textContent = 'PHASE ' + state.boss.phase + ' / 3';
      this.bossBarFill.style.width = Math.max(0, (state.boss.hp / state.boss.maxHp) * 100).toFixed(1) + '%';
    } else {
      this.bossBarWrap.style.display = 'none';
    }

    // Anchored Dialogue Box
    if (state.activeDialogue) {
      const line = state.activeDialogue.lines[state.activeDialogue.index] ?? '';
      this.dialogueEl.style.display = 'block';
      this.dialogueEl.innerHTML =
        '<div class="dialogue-speaker">' + state.activeDialogue.speaker + '</div>' +
        '<div class="dialogue-text">' + line + '</div>' +
        '<div class="dialogue-hint">Press E or click to continue</div>';
    } else {
      this.dialogueEl.style.display = 'none';
    }

    // Wordless / Minimal First-Need Control Glyph (Zone 1 onboarding + NPC talk prompt)
    if (state.activeDialogue || this.activeModal !== 'none') {
      this.glyphEl.style.display = 'none';
    } else if (nearestNpc) {
      this.glyphEl.style.display = 'flex';
      this.glyphEl.innerHTML = '<span class="glyph-key">E</span><span>' + nearestNpc.name + '</span>';
    } else if (state.zone === 1) {
      let glyphHtml = '';
      const isTouch = showTouch || this.input.mode === 'touch';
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
      if (glyphHtml) {
        this.glyphEl.style.display = 'flex';
        this.glyphEl.innerHTML = glyphHtml;
      } else {
        this.glyphEl.style.display = 'none';
      }
    } else {
      this.glyphEl.style.display = 'none';
    }

    // Sea Returns ending beat after boss defeat
    if (state.flags.seaReturned && state.endingTimer > 2.2) {
      this.showSeaReturnsEnding();
    }
  }
}
