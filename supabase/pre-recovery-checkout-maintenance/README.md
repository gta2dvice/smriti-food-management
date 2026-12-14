# Pre-recovery checkout maintenance deployment

This isolated function source is based on `cashfree-initiate` downloaded from the linked Supabase project and matched byte-for-byte to Git commit `2789d52` before adding the maintenance gate. It uses the old `create_order_with_items` payment path and does not reference the pending recovery columns or RPCs.

The gate is checked immediately after authentication and before request parsing, order creation, or inventory reservation. With the server secret `CASHFREE_CHECKOUT_ENABLED=false`, it returns HTTP 503. The payment verification and webhook functions are not part of this deployment and remain unchanged. JWT verification remains enabled.

## Commands — only after approval

From the repository root, first set the server-side gate, then deploy this one function using Supabase's API bundler (no Docker):

```powershell
npx --yes supabase@latest secrets set CASHFREE_CHECKOUT_ENABLED=false --remote=mhschrwrpeoagvllmkot --yes
npx --yes supabase@latest functions deploy cashfree-initiate --remote=mhschrwrpeoagvllmkot --use-api --workdir .\supabase\pre-recovery-checkout-maintenance --yes
```

Do not deploy `cashfree-initiate` from the main `supabase/functions` folder before the recovery migrations: that working-tree version selects `checkout_expires_at` and calls recovery RPCs that are not yet present remotely.

After maintenance is no longer needed and the reviewed rollout is approved, checkout can be re-enabled with:

```powershell
npx --yes supabase@latest secrets set CASHFREE_CHECKOUT_ENABLED=true --remote=mhschrwrpeoagvllmkot --yes
```

No remote secret or function was changed while preparing this package.
