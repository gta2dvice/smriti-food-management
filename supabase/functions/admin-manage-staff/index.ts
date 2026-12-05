import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireSuperAdmin } from '../_shared/auth.ts';
import { validateAdminStaffPayload } from './validation.mjs';

function logOperationFailure(operation: string, error: { code?: string; message?: string } | null) {
  console.error('admin-manage-staff operation failed', {
    operation,
    code: error?.code || 'UNKNOWN',
    message: error?.message || 'No database error message.'
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, 405);
  }

  try {
    const { adminClient, callerId } = await requireSuperAdmin(req);
    const body = await req.json().catch(() => null);
    const parsed = validateAdminStaffPayload(body);

    if (!parsed.ok) {
      return jsonResponse({ error: parsed.code, message: parsed.message }, 400);
    }

    const input = parsed.data;

    if (input.action === 'provision_staff') {
      // 1. Verify target shop (and optional counter belonging to that shop)
      const { data: shop, error: shopErr } = await adminClient
        .from('shops')
        .select('id, is_active')
        .eq('id', input.shopId)
        .single();

      if (shopErr) {
        logOperationFailure('shop_lookup', shopErr);
        return jsonResponse(
          { error: 'SHOP_LOOKUP_FAILED', message: 'Unable to verify target shop.' },
          500
        );
      }

      if (!shop || !shop.is_active) {
        return jsonResponse({ error: 'SHOP_NOT_FOUND', message: 'Target shop not found or inactive.' }, 404);
      }

      if (input.counterId) {
        const { data: counter, error: counterErr } = await adminClient
          .from('counters')
          .select('id')
          .eq('id', input.counterId)
          .eq('shop_id', input.shopId)
          .single();

        if (counterErr) {
          logOperationFailure('counter_lookup', counterErr);
        }

        if (counterErr || !counter) {
          return jsonResponse(
            { error: 'COUNTER_SHOP_MISMATCH', message: 'Counter does not belong to target shop.' },
            400
          );
        }
      }

      // 2. Find existing user by email in public.users or create via Supabase Auth Admin
      const { data: existingProfile, error: profileLookupErr } = await adminClient
        .from('users')
        .select('id, role')
        .eq('email', input.email)
        .maybeSingle();

      if (profileLookupErr) {
        logOperationFailure('existing_profile_lookup', profileLookupErr);
        return jsonResponse(
          { error: 'PROFILE_LOOKUP_FAILED', message: 'Unable to check for an existing staff account.' },
          500
        );
      }

      let targetUserId = existingProfile?.id ?? null;

      if (existingProfile?.role === 'SUPER_ADMIN') {
        return jsonResponse(
          { error: 'CANNOT_REASSIGN_ADMIN', message: 'Cannot reassign a super_admin to shop staff.' },
          409
        );
      }

      if (!targetUserId) {
        if (!input.password) {
          return jsonResponse(
            {
              error: 'PASSWORD_REQUIRED',
              message: 'Password (min 8 chars) is required when provisioning a new staff user.'
            },
            400
          );
        }

        const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
          email: input.email,
          password: input.password,
          email_confirm: true,
          user_metadata: { full_name: input.fullName }
        });

        if (createErr || !created?.user) {
          logOperationFailure('auth_user_create', createErr);
          return jsonResponse(
            { error: 'USER_CREATE_FAILED', message: 'Unable to create the staff sign-in account.' },
            400
          );
        }

        targetUserId = created.user.id;
      }

      // 3. Enforce authoritative role & profile details server-side
      const { data: updatedProfile, error: userUpdateErr } = await adminClient
        .from('users')
        .update({
          full_name: input.fullName,
          phone: input.phone,
          role: input.staffRole,
          is_active: true
        })
        .eq('id', targetUserId)
        .select('id')
        .maybeSingle();

      if (userUpdateErr) {
        logOperationFailure('staff_profile_update', userUpdateErr);
        return jsonResponse(
          { error: 'PROFILE_UPDATE_FAILED', message: 'Unable to update the staff profile.' },
          500
        );
      }

      if (!updatedProfile) {
        logOperationFailure('staff_profile_update', {
          code: 'PROFILE_NOT_FOUND',
          message: 'No public.users row matched the created or selected Auth user.'
        });
        return jsonResponse(
          { error: 'PROFILE_UPDATE_FAILED', message: 'Unable to update the staff profile.' },
          500
        );
      }

      // 4. Upsert shop_staff assignment
      const { data: staffRow, error: staffErr } = await adminClient
        .from('shop_staff')
        .upsert(
          {
            user_id: targetUserId,
            shop_id: input.shopId,
            counter_id: input.counterId,
            staff_role: input.staffRole,
            is_authorized: input.isAuthorized,
            authorized_by: callerId
          },
          { onConflict: 'user_id,shop_id' }
        )
        .select('*')
        .single();

      if (staffErr) {
        logOperationFailure('shop_staff_assignment_upsert', staffErr);
        return jsonResponse(
          { error: 'STAFF_ASSIGN_FAILED', message: 'Unable to save the shop staff assignment.' },
          500
        );
      }

      // 5. Audit log
      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        actor_id: callerId,
        actor_role: 'SUPER_ADMIN',
        action: 'STAFF_PROVISIONED',
        entity_type: 'shop_staff',
        entity_id: staffRow.id,
        metadata: {
          target_user_id: targetUserId,
          shop_id: input.shopId,
          staff_role: input.staffRole,
          is_authorized: input.isAuthorized
        }
      });

      if (auditErr) {
        logOperationFailure('staff_provision_audit_insert', auditErr);
      }

      return jsonResponse({ staff: staffRow }, 200);
    }

    // action === 'update_authorization'
    const { data: currentStaff, error: fetchStaffErr } = await adminClient
      .from('shop_staff')
      .select('id, user_id, shop_id, staff_role, counter_id')
      .eq('id', input.staffId)
      .single();

    if (fetchStaffErr || !currentStaff) {
      if (fetchStaffErr) logOperationFailure('staff_assignment_lookup', fetchStaffErr);
      return jsonResponse({ error: 'STAFF_NOT_FOUND', message: 'Staff record not found.' }, 404);
    }

    const { data: targetUser, error: targetUserErr } = await adminClient
      .from('users')
      .select('id, role')
      .eq('id', currentStaff.user_id)
      .single();

    if (targetUserErr) {
      logOperationFailure('staff_role_lookup', targetUserErr);
      return jsonResponse(
        { error: 'PROFILE_LOOKUP_FAILED', message: 'Unable to verify the staff profile.' },
        500
      );
    }

    if (targetUser?.role === 'SUPER_ADMIN') {
      return jsonResponse(
        { error: 'CANNOT_REASSIGN_ADMIN', message: 'Cannot modify super_admin role via staff endpoint.' },
        409
      );
    }

    if (input.counterId) {
      const { data: counter, error: counterErr } = await adminClient
        .from('counters')
        .select('id')
        .eq('id', input.counterId)
        .eq('shop_id', currentStaff.shop_id)
        .single();

      if (counterErr) logOperationFailure('counter_lookup', counterErr);

      if (!counter) {
        return jsonResponse(
          { error: 'COUNTER_SHOP_MISMATCH', message: 'Counter does not belong to staff shop.' },
          400
        );
      }
    }

    const nextRole = input.staffRole ?? currentStaff.staff_role;
    const nextCounter = input.counterId === undefined ? currentStaff.counter_id : input.counterId;

    if (input.staffRole && input.staffRole !== targetUser?.role) {
      const { error: roleUpdateErr } = await adminClient
        .from('users')
        .update({ role: nextRole })
        .eq('id', currentStaff.user_id);

      if (roleUpdateErr) {
        logOperationFailure('staff_role_update', roleUpdateErr);
        return jsonResponse(
          { error: 'ROLE_UPDATE_FAILED', message: 'Unable to update the staff role.' },
          500
        );
      }
    }

    const { data: updatedStaff, error: updateErr } = await adminClient
      .from('shop_staff')
      .update({
        is_authorized: input.isAuthorized,
        authorized_by: callerId,
        staff_role: nextRole,
        counter_id: nextCounter
      })
      .eq('id', currentStaff.id)
      .select('*')
      .single();

    if (updateErr) {
      logOperationFailure('staff_authorization_update', updateErr);
      return jsonResponse(
        { error: 'STAFF_UPDATE_FAILED', message: 'Unable to update the staff authorization.' },
        500
      );
    }

    const { error: auditErr } = await adminClient.from('audit_logs').insert({
      actor_id: callerId,
      actor_role: 'SUPER_ADMIN',
      action: 'STAFF_AUTHORIZATION_UPDATED',
      entity_type: 'shop_staff',
      entity_id: updatedStaff.id,
      metadata: {
        target_user_id: currentStaff.user_id,
        shop_id: currentStaff.shop_id,
        staff_role: nextRole,
        is_authorized: input.isAuthorized
      }
    });

    if (auditErr) {
      logOperationFailure('staff_authorization_audit_insert', auditErr);
    }

    return jsonResponse({ staff: updatedStaff }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
