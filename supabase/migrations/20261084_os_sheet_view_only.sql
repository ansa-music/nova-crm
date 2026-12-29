-- «Таблица ОС» — только для просмотра (просьба Nurba 29.12.2026: «то, что мы
-- там пишем, не должно на финку влиять, а только с финки туда»). Ячейки и новые
-- строки из Nova в Google-таблицу больше не уходят ни у кого.
--
-- Прежняя правка не удалена, а закрыта признаком `can_edit`: вернуть её —
-- `update public.os_sheet set can_edit = true` в SQL Editor.

alter table public.os_sheet add column if not exists can_edit boolean not null default false;

-- 'edit' — ОС и руководство, если правка открыта; 'view' — они же, пока закрыта,
-- и остальные участники при audience = 'all'; 'none' — остальные. Не участник — отказ.
create or replace function public.os_sheet_access(p_workspace text, p_audience text) returns text
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if p_workspace in (select public.rows_lead_workspaces()) or coalesce(public.rows_has_role(p_workspace, 'os'), false) then
    return case when exists (select 1 from public.os_sheet s where s.workspace_id = p_workspace and s.can_edit) then 'edit' else 'view' end;
  end if;
  return case when p_audience = 'all' then 'view' else 'none' end;
end;
$$;
revoke all on function public.os_sheet_access(text, text) from public, anon, authenticated;
