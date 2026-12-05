<script lang="ts">
import { messageFor } from '../lib/api.js';
import { pairWithCode } from '../lib/session.svelte.js';

let code = $state('');
let busy = $state(false);
let msg = $state('');

const submit = async (e: SubmitEvent) => {
  e.preventDefault();
  msg = '';
  busy = true;
  try {
    await pairWithCode(code.trim());
  } catch (err) {
    msg = messageFor(err);
  } finally {
    busy = false;
  }
};
</script>

<main class="wrap pair">
  <h1 class="brand">Argos</h1>
  <form class="panel stack" onsubmit={submit}>
    <h2>Parear este aparelho</h2>
    <p class="mu">Em um aparelho já pareado, abra Aparelhos e gere um código (vale 10 minutos). Digite-o aqui.</p>
    <label class="field" for="code">
      <span class="lab">Código</span>
      <input id="code" bind:value={code} autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" required />
    </label>
    <div class="msg bad" role="alert">{msg}</div>
    <button class="btn" type="submit" disabled={busy || code.trim().length < 6}>{busy ? 'Pareando…' : 'Parear'}</button>
  </form>
</main>
