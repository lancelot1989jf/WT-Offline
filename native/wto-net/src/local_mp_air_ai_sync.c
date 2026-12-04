/*
 * Thread synchronization for the shared air-AI `unsortedPlanes` vector on a LocalMP host.
 *
 * Aircraft physics and AI updates run across worker threads via `threadpool::parallel_for`
 * (2.61.0.60: 0x373e51 -> 0x39f5d0 -> 0xdf52b0 -> 0xe48740 -> 0xe42db0 -> 0x31a23e0 ->
 * 0xdb07e0 -> 0x7fba00). When a bot plane finishes its behavior tree, AirAi::update tail-calls
 * TeamAiManager::addToUnsortedPlanes (0x8007b0 -> 0x80a150 on 2.61.0.60). That function locks
 * the global unit table while resolving the unit, then mutates the team's shared
 * `unsortedPlanes` dag::Vector<uint32_t> (including reserve/HeapReAlloc) without any lock.
 *
 * Online clients skip this path (isHost == 0), and retail matches rarely run 31 bot aircraft on
 * one host. In LocalMP air battles, multiple same-team bots finishing tasks right after an
 * aircraft crash race on the vector and corrupt the Windows heap (0xC0000374).
 *
 * Wrapping the function with an exclusive SRWLOCK on LocalMP hosts keeps parallel physics intact
 * while serializing mutations of `unsortedPlanes`. The target performs no callbacks or re-entrant
 * calls and acquires only the global unit-table lock after ours, so lock ordering is fixed.
 */
#include "hook_config.h"
#include "local_mp_internal.h"
#include "local_mp_values.h"

typedef void (__fastcall *AddUnsortedPlaneFn)(void *team_mgr, uint32_t unit_no);

static AddUnsortedPlaneFn orig_add_unsorted_plane;
static SRWLOCK g_unsorted_planes_lock = SRWLOCK_INIT;

static void __fastcall hook_add_unsorted_plane(void *team_mgr, uint32_t unit_no)
{
    if (!local_mp_is_host()) {
        orig_add_unsorted_plane(team_mgr, unit_no);
        return;
    }
    AcquireSRWLockExclusive(&g_unsorted_planes_lock);
    orig_add_unsorted_plane(team_mgr, unit_no);
    ReleaseSRWLockExclusive(&g_unsorted_planes_lock);
}

int install_local_mp_air_ai_sync_hooks(void)
{
    const LocalMpHookSpec hook = {
        "air_ai_add_unsorted_plane",
        g_lmp.air_ai_add_unsorted_plane,
        (void *)&hook_add_unsorted_plane,
        (void **)&orig_add_unsorted_plane,
    };
    return local_mp_queue_hooks("local_mp_air_ai_sync", &hook, 1);
}
