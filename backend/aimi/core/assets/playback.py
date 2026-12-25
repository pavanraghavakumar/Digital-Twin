"""Pure handover sampler. The caller supplies one scoped, accepted evidence/run snapshot."""

from math import cos, isfinite, radians, sin
from typing import Literal

from pydantic import model_validator

from .contracts import Identity, Pose, Seconds
from .export import Key, Label, viewer
from .validation import AssetError, check_identity


class Evidence(Identity):
    actor_key: Key
    source_ref: Key


class Observation(Evidence):
    report_id: Key
    observed: Seconds
    received: Seconds
    status: Label
    pose: Pose | None
    confirmed: Literal[True]
    discontinuity: bool = False

    @model_validator(mode="after")
    def received_after_observation(self):
        if self.received < self.observed:
            raise ValueError("Receipt precedes observation")
        return self


class Activity(Evidence):
    run_id: Key
    start: Seconds
    end: Seconds
    status: Literal["succeeded"]

    @model_validator(mode="after")
    def interval(self):
        if self.end <= self.start:
            raise ValueError("Activity duration must be positive")
        return self


def blend(a, b, f):
    heading = (a.heading + ((b.heading - a.heading + 180) % 360 - 180) * f) % 360
    return Pose(enu=tuple(x + (y - x) * f for x, y in zip(a.enu, b.enu)), heading=heading)


def attach(local, parent, anchor):
    x, y, z = [a + b for a, b in zip(local.enu, anchor)]
    theta = radians(parent.heading)
    delta = (x * cos(theta) + y * sin(theta), y * cos(theta) - x * sin(theta), z)
    return Pose(
        enu=tuple(a + b for a, b in zip(parent.enu, delta)), heading=(parent.heading + local.heading) % 360
    )


def frame(
    package,
    actor_key,
    seconds,
    *,
    mode=None,
    observations=(),
    activities=(),
    run_id=None,
    stale_after=30,
    reduced_motion=False,
    detail="medium",
):
    """Reconstruct a frame solely from the shared cursor, including attachments on backward seek."""
    if any(type(n) not in (float, int) or not isfinite(n) or n < 0 for n in (seconds, stale_after)):
        raise AssetError("A finite non-negative clock is required")
    observations, activities = tuple(observations), tuple(activities)
    if not all(isinstance(o, Observation) for o in observations) or not all(
        isinstance(a, Activity) for a in activities
    ):
        raise AssetError("Supply confirmed observations and saved activities in their own streams")
    actors = {a.actor_key: a for a in package.scene.actors}
    tracks = {(t.actor_key, t.basis): t for t in package.scene.tracks}
    if actor_key not in actors:
        raise AssetError("Unknown actor")
    mode = actors[actor_key].basis if mode is None else mode
    for record in (*observations, *activities):
        check_identity(package.manifest, record, "source")
        basis = "recorded" if isinstance(record, Observation) else "projected"
        if (record.actor_key, basis) not in tracks or record.source_ref != tracks[
            record.actor_key, basis
        ].source_ref:
            raise AssetError("Source actor or reference mismatch")
    if len({o.report_id for o in observations}) != len(observations):
        raise AssetError("Duplicate report ID")
    if detail not in ("near", "medium", "far", "proxy"):
        raise AssetError("Unknown detail level")

    def sample(key):
        actor = actors[key]
        track = tracks.get((key, mode))
        if not track:
            raise AssetError(f"{key} has no {mode} binding")
        model = package.families[actor.model_key]
        level = "proxy" if model.proxy_only else detail
        result = dict(
            actor_key=key,
            model_key=actor.model_key,
            source_ref=track.source_ref,
            basis=mode,
            status="Unknown",
            visible=False,
            caption="Unknown",
            pose=None,
            viewer=None,
            clip=None,
            clip_seconds=0,
            detail=level,
            banners=package.scene.banners,
            readiness_contribution=0,
        )
        t = seconds
        moving = True
        reported = None
        if mode == "recorded":
            matches = sorted(
                (o for o in observations if o.actor_key == key and o.received <= seconds),
                key=lambda o: (o.observed, o.received, o.report_id),
            )
            if not matches:
                return result
            last = matches[-1]
            age = seconds - last.observed
            stale = age > stale_after
            result.update(
                report_id=last.report_id,
                observation=last.observed,
                received=last.received,
                reported=last.pose,
                age=age,
                stale=stale,
                status=last.status,
                caption=last.status,
            )
            if last.pose is None:
                return result
            reported = last.pose
            previous = next((o for o in reversed(matches) if o.observed < last.observed), None)
            moving = bool(
                previous
                and previous.pose
                and not stale
                and not last.discontinuity
                and last.observed - previous.observed <= stale_after
            )
            if moving and not reduced_motion:
                f = min(1, age / (last.observed - previous.observed))
                reported = blend(previous.pose, last.pose, f)
            result.update(illustrative=reported != last.pose, discontinuity=last.discontinuity)
            t = age
        elif mode == "projected":
            matches = [a for a in activities if a.actor_key == key and a.run_id == run_id]
            if len(matches) > 1:
                raise AssetError("Ambiguous saved activity")
            if not matches:
                return result
            activity = matches[0]
            moving = activity.start <= seconds < activity.end
            status = "Waiting" if seconds < activity.start else ("In progress" if moving else "Complete")
            result.update(run_id=run_id, start=activity.start, end=activity.end, status=status)
            # Only the illustrative interval is retimed. Its end and status come from the saved run.
            phase = max(0, min(1, (seconds - activity.start) / (activity.end - activity.start)))
            last = track.states[-1]
            # A terminal held pose starts at completion. All preceding movement states
            # scale together, including timed attachment, visibility and caption changes.
            span = last.at if len(track.states) > 1 and last.pose == "held" else last.at + last.duration
            t = phase * span
        else:
            result["status"] = None if mode == "decorative" else "Scripted"
        state = next(s for s in reversed(track.states) if s.at <= t)
        elapsed = min(t - state.at, state.duration)
        f = elapsed / state.duration
        if reduced_motion and f < 1:
            f = 0
        pose = reported or blend(state.start, state.end, f)
        visible = state.visible
        if state.parent:
            parent = sample(state.parent)
            if not parent["pose"]:
                return result
            anchor = package.families[parent["model_key"]].anchors[state.attachment]
            pose = attach(pose, parent["pose"], anchor)
            visible = visible and parent["visible"]
        if state.variant != model.variant:
            model = package.families[model.damage_variants[state.variant]]
            level = "proxy" if model.proxy_only else detail
            result["detail"] = level
        clip = (
            state.clip
            if visible
            and moving
            and t < state.at + state.duration
            and not reduced_motion
            and level != "proxy"
            else None
        )
        caption = state.still if reduced_motion else state.caption
        if mode == "recorded":
            caption = result["status"]
        elif mode == "projected" and not moving:
            caption = "Waiting for saved activity" if seconds < activity.start else "Saved activity complete"
        result.update(
            model_key=model.model_key,
            pose=pose,
            viewer=viewer(pose.enu),
            visible=visible,
            parent=state.parent,
            attachment=state.attachment,
            caption=caption,
            variant=state.variant,
            clip=clip,
            clip_seconds=elapsed % model.clips[clip] if clip else 0,
            asset=model.levels[level].path,
        )
        return result

    return sample(actor_key)
