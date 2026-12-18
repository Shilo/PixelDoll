extends SceneTree

const DOLL = preload("res://godot/Paperdoll.tscn")
var pick_data: Dictionary
var root_layer := Node2D.new()


func _initialize() -> void:
	call_deferred("_run")


func _elapsed(start: int) -> float:
	return (Time.get_ticks_usec() - start) / 1000.0


func _quantile(sorted: Array, point: float) -> Variant:
	if sorted.is_empty():
		return null
	return sorted[ceili(point * sorted.size()) - 1]


func _stats(values: Array) -> Dictionary:
	values.sort()
	return {
		"n": values.size(), "p50": _quantile(values, 0.50), "p95": _quantile(values, 0.95),
		"p99": _quantile(values, 0.99), "max": _quantile(values, 1.0)
	}


func _memory() -> Dictionary:
	return {
		"texture": RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TEXTURE_MEM_USED),
		"video": RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_VIDEO_MEM_USED),
		"godot_static": Performance.get_monitor(Performance.MEMORY_STATIC),
		"resources": Performance.get_monitor(Performance.OBJECT_RESOURCE_COUNT)
	}


func _create(index: int, count: int) -> Node2D:
	var doll := DOLL.instantiate() as Node2D
	doll.position = Vector2(384, 295) if count == 1 else Vector2(48 + (index % 8) * 96, 64 + (index / 8) * 64)
	root_layer.add_child(doll)
	doll.play_anim("walk", "south")
	return doll


func _change(doll: Node2D, index: int) -> bool:
	var material: String = pick_data.material
	var choice: Dictionary = pick_data.picks[index]
	for mat in doll.manifest.materials:
		if mat.id != material:
			continue
		# One transient stored ramp exercises the shipped CPU pipeline without modifying the controller.
		mat.variants["__probe"] = choice.ramp
		break
	return doll.set_variant(material, "__probe")


func _validate(doll: Node2D) -> bool:
	doll.body.pause()
	doll.body.set_frame_and_progress(2, 0.5)
	var pixels: Array[PackedByteArray] = []
	for index in [0, 1, 0]:
		if not _change(doll, index) or doll.body.frame != 2 or doll.body.frame_progress != 0.5:
			return false
		await RenderingServer.frame_post_draw
		pixels.append(root.get_texture().get_image().get_data())
	doll.body.play()
	return pixels[0] == pixels[2] and pixels[0] != pixels[1]


func _trial(workload: String, count: int) -> Dictionary:
	var baseline := _memory()
	var dolls: Array[Node2D] = []
	var updates: Array = []
	var frames: Array = []
	var post_draw: Array = []
	var draw_calls: Array = []
	var peak := baseline.duplicate()
	for index in range(count):
		var doll := _create(index, count)
		dolls.append(doll)
		if workload == "crowd":
			var start := Time.get_ticks_usec()
			_change(doll, index + 2)
			updates.append(_elapsed(start))
	for frame in range(12):
		await RenderingServer.frame_post_draw
	var last := Time.get_ticks_usec()
	var iterations := 512 if workload == "plateau" else 90
	var retained: Array = []
	for frame in range(iterations):
		await process_frame
		var start := Time.get_ticks_usec()
		var changed := false
		match workload:
			"dye":
				if frame == 10:
					changed = _change(dolls[0], 0)
			"picker", "plateau":
				changed = _change(dolls[0], frame + 2)
			"outfits":
				if frame % 4 == 0:
					changed = dolls[0].set_preset("adventurer" if frame % 8 else "base-only")
		if changed:
			updates.append(_elapsed(start))
		await RenderingServer.frame_post_draw
		if changed:
			post_draw.append(_elapsed(start))
		frames.append(_elapsed(last))
		last = Time.get_ticks_usec()
		draw_calls.append(RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME))
		var usage := _memory()
		for key in peak:
			peak[key] = max(peak[key], usage[key])
		if workload == "plateau" and frame + 1 in [8, 32, 128, 512]:
			retained.append({"colors": frame + 1, "memory": usage})
	var final := _memory()
	for doll in dolls:
		doll.queue_free()
	dolls.clear()
	for frame in range(120):
		await RenderingServer.frame_post_draw
	return {
		"workload": workload, "count": count, "set_ms": _stats(updates), "frame_ms": _stats(frames),
		"draw_proxy_ms": _stats(post_draw), "draw_calls": _stats(draw_calls), "baseline": baseline,
		"peak": peak, "retained": final, "cleanup": _memory(), "plateau": retained
	}


func _run() -> void:
	pick_data = JSON.parse_string(FileAccess.get_file_as_string("res://native-picks.json"))
	root.add_child(root_layer)
	Engine.max_fps = 60
	for frame in range(12):
		await RenderingServer.frame_post_draw
	var doll := _create(0, 1)
	if not await _validate(doll):
		push_error("Native A → B → A or animation phase failed")
		quit(1)
		return
	doll.queue_free()
	for frame in range(12):
		await RenderingServer.frame_post_draw
	var trials: Array = []
	for workload in ["steady", "preset-crowd", "dye", "picker", "outfits", "crowd", "plateau"]:
		trials.append(await _trial(workload, 64 if workload.ends_with("crowd") else 1))
	var result := {
		"godot": Engine.get_version_info().string, "adapter": RenderingServer.get_video_adapter_name(),
		"api": RenderingServer.get_video_adapter_api_version(), "validation": "A B A and phase passed",
		"trials": trials
	}
	var file := FileAccess.open("res://native-results.json", FileAccess.WRITE)
	file.store_string(JSON.stringify(result, "\t"))
	file.close()
	print("Native benchmark complete")
	quit()
