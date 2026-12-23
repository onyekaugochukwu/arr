<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { app, BIG_WORKSPACE, BACKUP_EVERY_DAYS, formatBytes } from '../state.svelte';

  type Banner = { id: string; kind: 'info' | 'warn'; text: string; actions: { label: string; run: () => void; primary?: boolean }[] };

  let privateWindow = $state(false);
  let dismissed = $state<Record<string, boolean>>(JSON.parse(sessionStorage.getItem('arr:banners') || '{}'));
  const now = Date.now();
  const snoozedUntil = Number(localStorage.getItem('arr:backup-snooze') || 0);

  const isSafari = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  const hosted = location.protocol.startsWith('http');

  onMount(async () => {
    // Private windows get a small, in-memory storage quota (well under the JS heap limit);
    // normal windows get a share of the disk. Same test as the detectIncognito library.
    try {
      const { quota = Infinity } = (await navigator.storage?.estimate?.()) ?? {};
      const limit = (performance as any).memory?.jsHeapSizeLimit ?? 1_073_741_824;
      privateWindow = quota < limit;
    } catch {
      /* unknown: say nothing */
    }
  });

  function dismiss(id: string) {
    dismissed[id] = true;
    sessionStorage.setItem('arr:banners', JSON.stringify(dismissed));
  }

  const backupDue = $derived.by(() => {
    if (!app.storage || app.storage.files === 0 || now < snoozedUntil) return false;
    const since = app.lastBackup || app.firstUse;
    return now - since > BACKUP_EVERY_DAYS * 86_400_000;
  });

  const banner = $derived.by<Banner | null>(() => {
    const list: Banner[] = [];
    if (app.updateReady)
      list.push({ id: 'update', kind: 'info', text: 'A new version of arr is ready.', actions: [{ label: 'Reload now', primary: true, run: () => app.updateReady?.() }] });
    if (privateWindow)
      list.push({
        id: 'private',
        kind: 'warn',
        text: "This looks like a private (Incognito) window: your files will be deleted when you close it. Download a backup before you leave.",
        actions: [{ label: 'Download backup', primary: true, run: () => app.backup() }],
      });
    if (isSafari && hosted && !standalone)
      list.push({
        id: 'safari',
        kind: 'warn',
        text: 'Safari deletes this site’s files if you don’t open it for 7 days. Add arr to the Dock (File › Add to Dock) to keep them, and download backups now and then.',
        actions: [{ label: 'Download backup', run: () => app.backup() }],
      });
    if (backupDue)
      list.push({
        id: 'backup',
        kind: 'info',
        text: app.lastBackup
          ? `Your last backup was ${Math.floor((now - app.lastBackup) / 86_400_000)} days ago. Download a fresh one so your work is safe if this browser is reset.`
          : 'You haven’t backed up your files yet. A backup is one .zip file you can keep on Google Drive or email to yourself.',
        actions: [
          { label: 'Download backup', primary: true, run: () => app.backup() },
          {
            label: 'Later',
            run: () => {
              localStorage.setItem('arr:backup-snooze', String(Date.now() + 3 * 86_400_000));
              dismiss('backup');
            },
          },
        ],
      });
    if (app.storage && app.storage.bytes > BIG_WORKSPACE)
      list.push({
        id: 'big',
        kind: 'warn',
        text: `Your files use ${formatBytes(app.storage.bytes)}. Big workspaces make arr slower to start; consider deleting large files you no longer need.`,
        actions: [{ label: 'See what’s using space', run: () => ((app.side = 'help'), (app.sideOpen = true)) }],
      });
    return list.find((b) => !dismissed[b.id]) ?? null;
  });
</script>

{#if banner}
  <div class="banner {banner.kind}" role="status">
    <Icon name={banner.kind === 'warn' ? 'warning' : 'info'} size={15} />
    <span class="text">{banner.text}</span>
    {#each banner.actions as a}
      <button class="btn small" class:primary={a.primary} onclick={a.run}>{a.label}</button>
    {/each}
    {#if banner.id !== 'update'}
      <button class="x" onclick={() => dismiss(banner.id)} aria-label="Dismiss" title="Hide for now"><Icon name="x" size={13} /></button>
    {/if}
  </div>
{/if}

<style>
  .banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 12px;
    font-size: 13px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--accent) 12%, var(--bg));
  }
  .banner.warn {
    background: color-mix(in srgb, #e5b450 16%, var(--bg));
  }
  .banner :global(svg) {
    flex: none;
  }
  .text {
    flex: 1;
    line-height: 1.4;
  }
  .x {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    display: flex;
    padding: 3px;
  }
</style>
