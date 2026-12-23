<script lang="ts">
  // Floating debug controls, shown while a program is being debugged (like VS Code's).
  import Icon from './Icon.svelte';
  import { app } from '../state.svelte';

  function onKey(e: KeyboardEvent) {
    if (!app.debugging) return;
    const map: Record<string, Parameters<typeof app.debugCommand>[0]> = { F5: 'continue', F10: 'over', F11: 'into' };
    let cmd = e.shiftKey ? (e.key === 'F11' ? 'out' : e.key === 'F5' ? 'stop' : undefined) : map[e.key];
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    app.debugCommand(cmd);
  }
  const paused = $derived(!!app.debug);
</script>

<svelte:window onkeydowncapture={onKey} />

{#if app.debugging}
  <div class="dbar" role="toolbar" aria-label="Debugger">
    <span class="state" class:paused>{paused ? `Paused · line ${app.debug?.line}` : 'Running…'}</span>
    <button disabled={!paused} onclick={() => app.debugCommand('continue')} title="Continue to the next breakpoint (F5)"><Icon name="play" size={14} /></button>
    <button disabled={!paused} onclick={() => app.debugCommand('over')} title="Step over: run this line (F10)"><Icon name="stepover" size={15} /></button>
    <button disabled={!paused} onclick={() => app.debugCommand('into')} title="Step into the function on this line (F11)"><Icon name="stepinto" size={15} /></button>
    <button disabled={!paused} onclick={() => app.debugCommand('out')} title="Step out of this function (Shift+F11)"><Icon name="stepout" size={15} /></button>
    <button class="stop" onclick={() => app.debugCommand('stop')} title="Stop debugging (Shift+F5)"><Icon name="stop" size={13} /></button>
  </div>
{/if}

<style>
  .dbar {
    position: absolute;
    top: 6px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 50;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 6px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
  }
  .state {
    font-size: 12px;
    color: var(--text-dim);
    padding: 0 8px 0 4px;
    white-space: nowrap;
  }
  .state.paused {
    color: #e5b450;
  }
  button {
    background: none;
    border: none;
    color: #4f9cf7;
    padding: 5px 6px;
    border-radius: 5px;
    cursor: pointer;
    display: flex;
  }
  button:hover:not(:disabled) {
    background: var(--row-hover);
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .stop {
    color: var(--danger);
  }
</style>
