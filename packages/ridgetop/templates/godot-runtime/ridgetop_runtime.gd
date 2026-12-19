extends Node3D

# Generic Ridgetop -> Godot 4 Runtime Bridge.
# Mirrors Ridgetop's core browser abstractions in native Godot 4:
#   - Low-Poly Renderer Bridge: Camera3D, DirectionalLight3D, WorldEnvironment (sky/ambient/distance fog),
#     up to 4 dynamic OmniLight3D point lights, and instanced MultiMeshInstance3D / pooled MeshInstance3D
#     batches supporting opaque, alpha, and additive blend modes.
#   - Rig & Animation Bridge: Hierarchical Node3D joint trees matching framework/animation.ts (createRig + JointPose).
#   - Particle Bridge: Pooled 3D velocity & parabolic-arc emitter matching createParticles().
#   - Soundscape & Audio Bridge: Multi-bus AudioServer mixer (Master, Music, SFX, Ambience) with WAV SFX
#     playback and ambient bed volume/filter control.
#   - Generic Asset, Compiled Module, and Persistent Save Storage helpers.

class GodotStorage extends RefCounted:
	var path: String = "user://ridgetop_save.json"
	var data: Dictionary = {}

	func _init(save_path: String = "user://ridgetop_save.json") -> void:
		path = save_path
		if FileAccess.file_exists(path):
			var raw := FileAccess.get_file_as_string(path)
			var parsed = JSON.parse_string(raw)
			if typeof(parsed) == TYPE_DICTIONARY:
				data = parsed

	func getItem(key: String) -> Variant:
		return data[key] if data.has(key) else null

	func setItem(key: String, value: String) -> void:
		data[key] = value
		_persist()

	func removeItem(key: String) -> void:
		data.erase(key)
		_persist()

	func clear() -> void:
		data.clear()
		_persist()

	func _persist() -> void:
		var f := FileAccess.open(path, FileAccess.WRITE)
		if f:
			f.store_string(JSON.stringify(data))


class InstancedBatch extends RefCounted:
	var node: MultiMeshInstance3D
	var multimesh: MultiMesh
	var material: Material
	var blend_mode: String = "opaque"
	var unlit: bool = false
	var count: int = 0
	var capacity: int = 0
	var _transforms: Array[Transform3D] = []
	var _colors: Array[Color] = []

	func _init(mesh_res: Mesh, mat: Material, blend: String, is_unlit: bool, initial_cap: int, parent_node: Node) -> void:
		blend_mode = blend
		unlit = is_unlit
		material = mat
		capacity = maxi(4, initial_cap)
		multimesh = MultiMesh.new()
		multimesh.transform_format = MultiMesh.TRANSFORM_3D
		multimesh.use_colors = true
		multimesh.mesh = mesh_res
		multimesh.instance_count = capacity
		multimesh.visible_instance_count = 0
		node = MultiMeshInstance3D.new()
		node.multimesh = multimesh
		node.material_override = material
		if is_unlit or blend != "opaque":
			node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if parent_node:
			parent_node.add_child(node)

	func clear() -> void:
		count = 0
		_transforms.clear()
		_colors.clear()
		if multimesh:
			multimesh.visible_instance_count = 0

	func _ensure_capacity(needed: int) -> void:
		if needed <= capacity:
			return
		var next_cap := maxi(capacity * 2, needed)
		capacity = next_cap
		multimesh.instance_count = capacity
		for i in range(count):
			multimesh.set_instance_transform(i, _transforms[i])
			multimesh.set_instance_color(i, _colors[i])

	func add(pos_val: Variant, scl_val: Variant = Vector3.ONE, rot: Variant = 0.0, col_val: Variant = Color.WHITE, _unlit_override: Variant = 0.0) -> void:
		_ensure_capacity(count + 1)
		var pos := RigInstance._vec3_from(pos_val, Vector3.ZERO)
		var scl := _scale_from_variant(scl_val, Vector3.ONE)
		var col := _color_from_variant(col_val, Color.WHITE)
		var q := _coerce_quat(rot)
		var safe_scl := Vector3(maxf(0.0001, scl.x), maxf(0.0001, scl.y), maxf(0.0001, scl.z))
		var xf := Transform3D(Basis(q).scaled_local(safe_scl), pos)
		_transforms.append(xf)
		_colors.append(col)
		multimesh.set_instance_transform(count, xf)
		multimesh.set_instance_color(count, col)
		count += 1
		multimesh.visible_instance_count = count

	func flush() -> void:
		if multimesh:
			multimesh.visible_instance_count = count

	func get_count() -> int:
		return count

	func get_blend_mode() -> String:
		return blend_mode

	func dispose() -> void:
		clear()
		if node and is_instance_valid(node):
			node.queue_free()
		node = null

	static func _scale_from_variant(v: Variant, fallback: Vector3) -> Vector3:
		if v is float or v is int:
			var s := maxf(0.0001, float(v))
			return Vector3(s, s, s)
		var vec := RigInstance._vec3_from(v, fallback)
		return Vector3(maxf(0.0001, vec.x), maxf(0.0001, vec.y), maxf(0.0001, vec.z))

	static func _color_from_variant(v: Variant, fallback: Color) -> Color:
		if v is Color:
			return v as Color
		if v is String:
			var s := (v as String).strip_edges()
			return Color(s) if s != "" else fallback
		if v is Array:
			var a := v as Array
			if a.size() >= 4:
				return Color(float(a[0]), float(a[1]), float(a[2]), float(a[3]))
			if a.size() >= 3:
				return Color(float(a[0]), float(a[1]), float(a[2]), 1.0)
		if v is Dictionary:
			var d := v as Dictionary
			return Color(float(d.get("r", fallback.r)), float(d.get("g", fallback.g)), float(d.get("b", fallback.b)), float(d.get("a", fallback.a)))
		return fallback

	static func _coerce_quat(rot: Variant) -> Quaternion:
		if rot is Quaternion:
			return rot as Quaternion
		if rot is float or rot is int:
			return Quaternion(Vector3.UP, float(rot))
		if rot is Vector3:
			var v := rot as Vector3
			return _euler_to_quat(v.x, v.y, v.z)
		if rot is Array:
			var a := rot as Array
			if a.size() >= 4:
				return Quaternion(float(a[0]), float(a[1]), float(a[2]), float(a[3])).normalized()
			if a.size() >= 3:
				return _euler_to_quat(float(a[0]), float(a[1]), float(a[2]))
		return Quaternion.IDENTITY

	static func _euler_to_quat(pitch: float, yaw: float, roll: float) -> Quaternion:
		var sx := sin(pitch * 0.5)
		var cx := cos(pitch * 0.5)
		var sy := sin(yaw * 0.5)
		var cy := cos(yaw * 0.5)
		var sz := sin(roll * 0.5)
		var cz := cos(roll * 0.5)
		return Quaternion(
			cy * sx * cz + sy * cx * sz,
			sy * cx * cz - cy * sx * sz,
			cy * cx * sz - sy * sx * cz,
			cy * cx * cz + sy * sx * sz
		)


class MeshInstancePool extends RefCounted:
	var mesh: Mesh
	var base_material: Material
	var blend_mode: String = "opaque"
	var unlit: float = 0.0
	var parent_node: Node
	var _runtime: Node
	var pool: Array[MeshInstance3D] = []
	var cursor: int = 0

	func _init(mesh_res: Mesh, mat: Material, blend: String, unlit_val: float, parent: Node, rt: Node = null) -> void:
		mesh = mesh_res
		base_material = mat
		blend_mode = blend
		unlit = unlit_val
		parent_node = parent
		_runtime = rt

	func begin_frame() -> void:
		cursor = 0

	func acquire(pos_val: Variant = Vector3.ZERO, scl_val: Variant = Vector3.ONE, rot: Variant = 0.0, col_val: Variant = null) -> MeshInstance3D:
		while pool.size() <= cursor:
			var mi := MeshInstance3D.new()
			mi.mesh = mesh
			var dup_mat: Material = base_material.duplicate() as Material
			mi.material_override = dup_mat
			if unlit > 0.65 or blend_mode != "opaque":
				mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			if _runtime != null and dup_mat is ShaderMaterial:
				_runtime._register_rt_shader_material(dup_mat as ShaderMaterial)
			if parent_node:
				parent_node.add_child(mi)
			pool.append(mi)
		var node: MeshInstance3D = pool[cursor]
		cursor += 1
		node.visible = true
		node.position = RigInstance._vec3_from(pos_val, Vector3.ZERO)
		node.scale = InstancedBatch._scale_from_variant(scl_val, Vector3.ONE)
		node.quaternion = InstancedBatch._coerce_quat(rot)
		if col_val != null:
			var c := InstancedBatch._color_from_variant(col_val, Color.WHITE)
			if node.material_override is ShaderMaterial:
				var sm := node.material_override as ShaderMaterial
				sm.set_shader_parameter("u_tint", Vector4(c.r, c.g, c.b, c.a))
			elif node.material_override is StandardMaterial3D:
				var mat := node.material_override as StandardMaterial3D
				if unlit > 0.02 and mat.shading_mode != BaseMaterial3D.SHADING_MODE_UNSHADED:
					var lit_w := 1.0 - unlit
					mat.albedo_color = Color(c.r * lit_w, c.g * lit_w, c.b * lit_w, c.a)
					mat.emission_enabled = true
					mat.emission = Color(c.r, c.g, c.b, 1.0)
					mat.emission_energy_multiplier = unlit
				else:
					mat.albedo_color = c
		return node

	func end_frame() -> void:
		for i in range(cursor, pool.size()):
			if is_instance_valid(pool[i]):
				pool[i].visible = false

	func get_active_count() -> int:
		return cursor

	func get_pool_size() -> int:
		return pool.size()

	func dispose() -> void:
		for mi in pool:
			if is_instance_valid(mi):
				mi.queue_free()
		pool.clear()
		cursor = 0


class RigInstance extends RefCounted:
	var root: Node3D
	var joints: Dictionary = {}
	var pivots: Dictionary = {}
	var parent_ids: Dictionary = {}
	var order: Array[String] = []
	var world_transforms: Dictionary = {}

	func _init(parent_node: Node) -> void:
		root = Node3D.new()
		root.name = "RigRoot"
		if parent_node:
			parent_node.add_child(root)

	func get_joint(joint_id: String) -> Node3D:
		if joints.has(joint_id):
			return joints[joint_id] as Node3D
		return null

	func get_joint_world_position(joint_id: String) -> Vector3:
		if world_transforms.has(joint_id):
			var xf: Dictionary = world_transforms[joint_id]
			return xf.get("position", Vector3.ZERO) as Vector3
		return Vector3.ZERO

	func apply_poses(poses: Dictionary, root_pose: Dictionary = {}) -> Dictionary:
		var root_pos := root.position
		if root_pose.has("position"):
			root_pos = _vec3_from(root_pose["position"], root_pos)
		var root_rot := root.quaternion
		if root_pose.has("rotation"):
			root_rot = InstancedBatch._coerce_quat(root_pose["rotation"])
		elif root_pose.has("yaw"):
			root_rot = Quaternion(Vector3.UP, float(root_pose["yaw"]))
		var root_scl := root.scale
		if root_pose.has("scale"):
			var sv = root_pose["scale"]
			if sv is float or sv is int:
				var sf := maxf(0.0001, float(sv))
				root_scl = Vector3(sf, sf, sf)
			else:
				root_scl = _vec3_from(sv, Vector3.ONE)
				root_scl = Vector3(maxf(0.0001, root_scl.x), maxf(0.0001, root_scl.y), maxf(0.0001, root_scl.z))
		root.position = root_pos
		root.quaternion = root_rot
		root.scale = root_scl

		for jid in order:
			var pose: Dictionary = {}
			if poses.has(jid) and poses[jid] is Dictionary:
				pose = poses[jid] as Dictionary
			var pid := str(parent_ids.get(jid, ""))
			var p_pos := root_pos
			var p_rot := root_rot
			var p_scl := root_scl
			if pid != "" and world_transforms.has(pid):
				var pxf: Dictionary = world_transforms[pid]
				p_pos = pxf["position"] as Vector3
				p_rot = pxf["quaternion"] as Quaternion
				p_scl = pxf["scale"] as Vector3

			var piv: Vector3 = pivots.get(jid, Vector3.ZERO) as Vector3
			var off := _vec3_from(pose.get("position", Vector3.ZERO), Vector3.ZERO) if pose.has("position") else Vector3.ZERO
			var local_pos := piv + off
			var local_rot := InstancedBatch._coerce_quat(pose["rotation"]) if pose.has("rotation") else Quaternion.IDENTITY
			var raw_scl := Vector3.ONE
			if pose.has("scale"):
				var jsv = pose["scale"]
				if jsv is float or jsv is int:
					var jsf := float(jsv)
					raw_scl = Vector3(jsf, jsf, jsf)
				else:
					raw_scl = _vec3_from(jsv, Vector3.ONE)
			var local_scl := Vector3(maxf(0.0001, raw_scl.x), maxf(0.0001, raw_scl.y), maxf(0.0001, raw_scl.z))

			var jnode: Node3D = joints[jid] as Node3D
			if jnode and is_instance_valid(jnode):
				jnode.position = local_pos
				jnode.quaternion = local_rot
				jnode.scale = local_scl

			var scaled_local := Vector3(local_pos.x * p_scl.x, local_pos.y * p_scl.y, local_pos.z * p_scl.z)
			var w_pos := p_pos + (p_rot * scaled_local)
			var w_rot := (p_rot * local_rot).normalized()
			var w_scl := Vector3(p_scl.x * local_scl.x, p_scl.y * local_scl.y, p_scl.z * local_scl.z)
			world_transforms[jid] = {
				"position": w_pos,
				"quaternion": w_rot,
				"scale": w_scl,
				"node": jnode
			}
		return world_transforms

	func dispose() -> void:
		if root and is_instance_valid(root):
			root.queue_free()
		root = null
		joints.clear()
		pivots.clear()
		parent_ids.clear()
		order.clear()
		world_transforms.clear()

	static func _vec3_from(v: Variant, fallback: Vector3) -> Vector3:
		if v is Vector3:
			return v as Vector3
		if v is Array and (v as Array).size() >= 3:
			var a := v as Array
			return Vector3(float(a[0]), float(a[1]), float(a[2]))
		if v is Dictionary:
			var d := v as Dictionary
			return Vector3(float(d.get("x", fallback.x)), float(d.get("y", fallback.y)), float(d.get("z", fallback.z)))
		return fallback


class ParticleSystem extends RefCounted:
	var max_particles: int = 240
	var particles: Array[Dictionary] = []
	var batches: Dictionary = {}
	var root: Node3D
	var _runtime: Node

	func _init(rt: Node, limit: int, parent_node: Node) -> void:
		_runtime = rt
		max_particles = maxi(1, limit)
		root = Node3D.new()
		root.name = "ParticlesRoot"
		if parent_node:
			parent_node.add_child(root)

	func get_count() -> int:
		return particles.size()

	func clear() -> void:
		particles.clear()
		for b in batches.values():
			(b as InstancedBatch).clear()

	func _push(p: Dictionary) -> void:
		if particles.size() >= max_particles:
			particles.pop_front()
		particles.append(p)

	func spawn(opts: Dictionary) -> void:
		var pos: Vector3 = _runtime._to_vec3(opts.get("position", Vector3.ZERO), Vector3.ZERO)
		var vel: Vector3 = _runtime._to_vec3(opts.get("velocity", Vector3.ZERO), Vector3.ZERO)
		var scl: Vector3 = _runtime._to_scale_vec3(opts.get("scale", Vector3.ONE), Vector3.ONE)
		var col: Color = _runtime._to_color(opts.get("color", Color.WHITE), Color.WHITE)
		var end_scale := float(opts.get("endScale", opts.get("end_scale", 0.05)))
		var alpha_fade := bool(opts.get("alphaFade", opts.get("alpha_fade", false)))
		var blend := str(opts.get("blend", "opaque"))
		if alpha_fade and blend == "opaque":
			blend = "alpha"
		_push({
			"mode": "vel",
			"mesh": opts.get("mesh", "box"),
			"blend": blend,
			"alpha_fade": alpha_fade,
			"pos": pos,
			"vel": vel,
			"from": pos,
			"to": pos,
			"peak": 0.0,
			"gravity": float(opts.get("gravity", 0.0)),
			"drag": float(opts.get("drag", 0.0)),
			"scale": scl,
			"end_scale": end_scale,
			"yaw": float(opts.get("yaw", 0.0)),
			"spin": float(opts.get("spin", 0.0)),
			"color": col,
			"unlit": float(opts.get("unlit", 0.0)),
			"age": 0.0,
			"life": maxf(0.05, float(opts.get("life", 0.5)))
		})

	func arc(opts: Dictionary) -> void:
		var from_pos: Vector3 = _runtime._to_vec3(opts.get("from", Vector3.ZERO), Vector3.ZERO)
		var to_pos: Vector3 = _runtime._to_vec3(opts.get("to", Vector3.ZERO), Vector3.ZERO)
		var scl: Vector3 = _runtime._to_scale_vec3(opts.get("scale", Vector3.ONE), Vector3.ONE)
		var col: Color = _runtime._to_color(opts.get("color", Color.WHITE), Color.WHITE)
		var end_scale := float(opts.get("endScale", opts.get("end_scale", 0.65)))
		_push({
			"mode": "arc",
			"mesh": opts.get("mesh", "box"),
			"blend": str(opts.get("blend", "opaque")),
			"alpha_fade": false,
			"pos": from_pos,
			"vel": Vector3.ZERO,
			"from": from_pos,
			"to": to_pos,
			"peak": float(opts.get("peak", 1.6)),
			"gravity": 0.0,
			"drag": 0.0,
			"scale": scl,
			"end_scale": end_scale,
			"yaw": 0.0,
			"spin": float(opts.get("spin", 6.0)),
			"color": col,
			"unlit": float(opts.get("unlit", 0.25)),
			"age": 0.0,
			"life": maxf(0.08, float(opts.get("duration", 0.4)))
		})

	func step(dt: float) -> void:
		var i := particles.size() - 1
		while i >= 0:
			var p: Dictionary = particles[i]
			var age := float(p["age"]) + dt
			var life := float(p["life"])
			if age >= life:
				particles.remove_at(i)
				i -= 1
				continue
			p["age"] = age
			p["yaw"] = float(p["yaw"]) + float(p["spin"]) * dt
			if str(p["mode"]) == "vel":
				var v: Vector3 = p["vel"] as Vector3
				v.y -= float(p["gravity"]) * dt
				var drag := float(p["drag"])
				if drag > 0.0:
					var damp := maxf(0.0, 1.0 - drag * dt)
					v *= damp
				p["vel"] = v
				p["pos"] = (p["pos"] as Vector3) + v * dt
			else:
				var u := age / life
				var fpos: Vector3 = p["from"] as Vector3
				var tpos: Vector3 = p["to"] as Vector3
				var interp := fpos.lerp(tpos, u)
				interp.y += sin(u * PI) * float(p["peak"])
				p["pos"] = interp
			i -= 1
		emit_batches()

	func emit_batches() -> void:
		for b in batches.values():
			(b as InstancedBatch).clear()
		for p in particles:
			var u := clampf(float(p["age"]) / maxf(0.0001, float(p["life"])), 0.0, 1.0)
			var end_s := float(p["end_scale"])
			var factor := (1.0 + sin(u * PI) * 0.22 - (1.0 - end_s) * u * 0.5) if str(p["mode"]) == "arc" else maxf(0.02, 1.0 + (end_s - 1.0) * u)
			var base_scl: Vector3 = p["scale"] as Vector3
			var scl := Vector3(maxf(0.01, base_scl.x * factor), maxf(0.01, base_scl.y * factor), maxf(0.01, base_scl.z * factor))
			var col: Color = p["color"] as Color
			if bool(p["alpha_fade"]):
				col = Color(col.r, col.g, col.b, col.a * (1.0 - u))
			var blend := str(p["blend"])
			var is_unlit := float(p["unlit"]) > 0.35 or blend == "additive"
			var mesh_spec = p["mesh"]
			var mesh_key := str(mesh_spec) if mesh_spec is String else str(mesh_spec.get_instance_id())
			var batch_key := "%s|%s|%d" % [mesh_key, blend, 1 if is_unlit else 0]
			var batch: InstancedBatch
			if batches.has(batch_key):
				batch = batches[batch_key] as InstancedBatch
			else:
				batch = _runtime.create_batch(mesh_spec, blend, 32, is_unlit, root)
				batches[batch_key] = batch
			batch.add(p["pos"] as Vector3, scl, float(p["yaw"]), col, float(p["unlit"]))

	func dispose() -> void:
		particles.clear()
		for b in batches.values():
			(b as InstancedBatch).dispose()
		batches.clear()
		if root and is_instance_valid(root):
			root.queue_free()
		root = null
		_runtime = null


const MAX_POINT_LIGHTS: int = 4

var host_root: Node3D = null
var camera: Camera3D = null
var directional_light: DirectionalLight3D = null
var world_env: WorldEnvironment = null
var ui: Control = null
var point_lights: Array[OmniLight3D] = []
var lighting_state: Dictionary = {
	"direction": Vector3(-0.48, 0.8, 0.36).normalized(),
	"ambient": 0.52,
	"color": Color(1.0, 1.0, 1.0, 1.0),
	"sky_color": Color(0.72, 0.84, 0.98, 1.0),
	"ground_color": Color(0.36, 0.30, 0.28, 1.0),
	"has_hemi": false,
	"toon_steps": 0.0,
	"rim_color": Color(1.0, 1.0, 1.0, 1.0),
	"rim_strength": 0.0,
	"spec_strength": 0.14,
	"spec_power": 32.0,
	"filmic_threshold": 0.85,
	"shadow_color": Color(0.22, 0.28, 0.42, 1.0),
	"shadow_strength": 0.46,
	"fog_color": Color(0.129, 0.224, 0.243, 1.0),
	"fog_near": 0.0,
	"fog_far": 0.0,
	"fog_enabled": false,
	"active_points": 0,
	"point_pos": [Vector4.ZERO, Vector4.ZERO, Vector4.ZERO, Vector4.ZERO],
	"point_col": [Vector4.ZERO, Vector4.ZERO, Vector4.ZERO, Vector4.ZERO]
}

var ridgetop_shader_enabled: bool = false
var _rt_spatial_shaders: Dictionary = {}
var _rt_shared_materials: Dictionary = {}
var _rt_shader_materials: Array[WeakRef] = []
var _env_pack: Projection = Projection.IDENTITY
var _fx_pack: Projection = Projection.IDENTITY
var _point_pos_pack: Projection = Projection.IDENTITY
var _point_col_pack: Projection = Projection.IDENTITY

var texture_cache: Dictionary = {}
var shader_cache: Dictionary = {}
var font_cache: Dictionary = {}
var _shader_uniform_types: Dictionary = {}
var _mat2_regex: RegEx = null

var _backdrop_viewport: SubViewport = null
var _backdrop_rect: ColorRect = null
var _backdrop_mat: ShaderMaterial = null
var _backdrop_sky_mat: ShaderMaterial = null
var _backdrop_sky: Sky = null
var _backdrop_shader_name: String = ""
var _backdrop_active: bool = false
var _backdrop_accum: float = 0.0

var _post_layer: CanvasLayer = null
var _post_rect: ColorRect = null
var _post_mat: ShaderMaterial = null
var _post_shader_name: String = ""

var _ui_canvas_layer: CanvasLayer = null
var _canvas2d_layers: Array[Control] = []

var sound_enabled: bool = true
var music_enabled: bool = true
var master_volume: float = 0.72
var music_volume: float = 0.16
var sfx_volume: float = 0.28
var ambience_volume: float = 1.0
var sfx_players: Array[AudioStreamPlayer] = []
var _sfx_cursor: int = 0
var ambient_beds: Dictionary = {}
var audio_cache: Dictionary = {}
var _pink_noise_stream: AudioStreamWAV = null
var _music_filter: AudioEffectLowPassFilter = null
var _ambience_filter: AudioEffectLowPassFilter = null

var models_cache: Dictionary = {}
var mesh_cache: Dictionary = {}
var _srgb_mesh_cache: Dictionary = {}
var rt_script: GDScript = null
var storage: GodotStorage = null
var _batches: Array = []
var _pools: Array = []
var _rigs: Array = []
var _particle_systems: Array = []
var _initialized: bool = false

func setup(root_node: Node3D, cam: Camera3D = null, dir_light: DirectionalLight3D = null, env: WorldEnvironment = null, ui_node: Control = null) -> void:
	if _initialized:
		return
	_initialized = true
	host_root = root_node if root_node != null else self
	camera = cam if cam != null else (host_root.get_node_or_null("Camera3D") as Camera3D)
	if camera == null:
		camera = Camera3D.new()
		camera.name = "Camera3D"
		camera.current = true
		host_root.add_child(camera)

	directional_light = dir_light if dir_light != null else (host_root.get_node_or_null("DirectionalLight3D") as DirectionalLight3D)
	if directional_light == null:
		directional_light = DirectionalLight3D.new()
		directional_light.name = "DirectionalLight3D"
		directional_light.light_energy = 1.15
		host_root.add_child(directional_light)

	world_env = env if env != null else (host_root.get_node_or_null("WorldEnvironment") as WorldEnvironment)
	if world_env == null:
		world_env = WorldEnvironment.new()
		world_env.name = "WorldEnvironment"
		host_root.add_child(world_env)
	if world_env.environment == null:
		var e := Environment.new()
		e.background_mode = Environment.BG_COLOR
		e.background_color = Color(0.129, 0.224, 0.243, 1.0)
		e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
		e.ambient_light_color = Color(0.86, 0.93, 0.94, 1.0)
		e.ambient_light_energy = 0.62
		world_env.environment = e

	ui = ui_node if ui_node != null else (host_root.get_node_or_null("UI") as Control)

	point_lights.clear()
	for i in range(MAX_POINT_LIGHTS):
		var pl := OmniLight3D.new()
		pl.name = "PointLight%d" % i
		pl.visible = false
		pl.omni_attenuation = 1.5
		add_child(pl)
		point_lights.append(pl)

	ensure_audio_buses()
	sfx_players.clear()
	for _i in range(8):
		var p := AudioStreamPlayer.new()
		p.bus = "SFX"
		add_child(p)
		sfx_players.append(p)

	storage = GodotStorage.new()
	if ResourceLoader.exists("res://scripts/compiled/rt.gd"):
		rt_script = load("res://scripts/compiled/rt.gd")
	_rebuild_lighting_packs()
	if get_viewport() != null and not get_viewport().size_changed.is_connected(_on_runtime_viewport_resized):
		get_viewport().size_changed.connect(_on_runtime_viewport_resized)

func _process(delta: float) -> void:
	if _backdrop_active and _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		_backdrop_accum += delta
		if _backdrop_accum >= 0.0333:
			_backdrop_accum = fmod(_backdrop_accum, 0.0333)
			_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE

func _on_runtime_viewport_resized() -> void:
	if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		_backdrop_viewport.size = _compute_half_viewport_size()
		if _backdrop_rect != null and is_instance_valid(_backdrop_rect):
			_backdrop_rect.size = Vector2(_backdrop_viewport.size)
		if _backdrop_active:
			_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE

func _compute_half_viewport_size() -> Vector2i:
	if get_viewport() == null:
		return Vector2i(1280, 720)
	var vp := get_viewport().get_visible_rect().size
	var w := clampi(int(round(vp.x)), 64, 1280)
	var h := clampi(int(round(vp.y)), 64, 720)
	return Vector2i(w, h)

func _exit_tree() -> void:
	cleanup()

func cleanup() -> void:
	for p in sfx_players:
		if is_instance_valid(p):
			p.stop()
			p.stream = null
	for bed_val in ambient_beds.values():
		var bed: Dictionary = bed_val as Dictionary
		var bp = bed.get("player", null)
		if bp is AudioStreamPlayer and is_instance_valid(bp):
			(bp as AudioStreamPlayer).stop()
			(bp as AudioStreamPlayer).stream = null
			(bp as AudioStreamPlayer).queue_free()
	ambient_beds.clear()
	for b in _batches:
		if b != null:
			(b as InstancedBatch).dispose()
	_batches.clear()
	for pool in _pools:
		if pool != null:
			(pool as MeshInstancePool).dispose()
	_pools.clear()
	for rig in _rigs:
		if rig != null:
			(rig as RigInstance).dispose()
	_rigs.clear()
	for ps in _particle_systems:
		if ps != null:
			(ps as ParticleSystem).dispose()
	_particle_systems.clear()
	for val in models_cache.values():
		if val is Node and is_instance_valid(val):
			(val as Node).free()
	models_cache.clear()
	mesh_cache.clear()
	_srgb_mesh_cache.clear()
	audio_cache.clear()
	texture_cache.clear()
	shader_cache.clear()
	font_cache.clear()
	_shader_uniform_types.clear()
	_rt_shared_materials.clear()
	_rt_shader_materials.clear()
	_rt_spatial_shaders.clear()
	for c2d in _canvas2d_layers:
		if is_instance_valid(c2d):
			c2d.queue_free()
	_canvas2d_layers.clear()
	if _ui_canvas_layer != null and is_instance_valid(_ui_canvas_layer):
		_ui_canvas_layer.queue_free()
	_ui_canvas_layer = null
	if _post_layer != null and is_instance_valid(_post_layer):
		_post_layer.queue_free()
	_post_layer = null
	_post_rect = null
	_post_mat = null
	if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		_backdrop_viewport.queue_free()
	_backdrop_viewport = null
	_backdrop_rect = null
	_backdrop_mat = null
	_backdrop_sky_mat = null
	_backdrop_sky = null
	_backdrop_active = false
	_pink_noise_stream = null
	if rt_script:
		rt_script.clear_modules()

# ==============================================================================
# CONVERSION & MATH HELPERS
# ==============================================================================

static func quat_from_euler(pitch: float = 0.0, yaw: float = 0.0, roll: float = 0.0) -> Quaternion:
	return InstancedBatch._euler_to_quat(pitch, yaw, roll)

func _to_vec3(v: Variant, fallback: Vector3 = Vector3.ZERO) -> Vector3:
	if v is Vector3:
		return v as Vector3
	if v is Array and (v as Array).size() >= 3:
		var a := v as Array
		return Vector3(float(a[0]), float(a[1]), float(a[2]))
	if v is Dictionary:
		var d := v as Dictionary
		return Vector3(float(d.get("x", fallback.x)), float(d.get("y", fallback.y)), float(d.get("z", fallback.z)))
	return fallback

func _to_scale_vec3(v: Variant, fallback: Vector3 = Vector3.ONE) -> Vector3:
	if v is float or v is int:
		var s := maxf(0.0001, float(v))
		return Vector3(s, s, s)
	var vec := _to_vec3(v, fallback)
	return Vector3(maxf(0.0001, vec.x), maxf(0.0001, vec.y), maxf(0.0001, vec.z))

func _to_color(v: Variant, fallback: Color = Color.WHITE) -> Color:
	if v is Color:
		return v as Color
	if v is String:
		var s := (v as String).strip_edges()
		if s != "":
			return Color(s)
		return fallback
	if v is Array:
		var a := v as Array
		if a.size() >= 4:
			return Color(float(a[0]), float(a[1]), float(a[2]), float(a[3]))
		if a.size() >= 3:
			return Color(float(a[0]), float(a[1]), float(a[2]), 1.0)
	if v is Dictionary:
		var d := v as Dictionary
		return Color(float(d.get("r", fallback.r)), float(d.get("g", fallback.g)), float(d.get("b", fallback.b)), float(d.get("a", fallback.a)))
	return fallback

static func _safe_looking_at(forward: Vector3, up_hint: Vector3 = Vector3.UP) -> Basis:
	var f := forward
	if f.length_squared() < 1e-8:
		f = Vector3.FORWARD
	else:
		f = f.normalized()
	var up := up_hint.normalized() if up_hint.length_squared() > 1e-8 else Vector3.UP
	if absf(f.dot(up)) > 0.995:
		up = Vector3.BACK if absf(f.y) > 0.5 else Vector3.UP
	return Basis.looking_at(f, up)

# ==============================================================================
# SCENE, CAMERA & LOW-POLY LIGHTING BRIDGE (matches renderer.setLighting)
# ==============================================================================

func set_clear_color(col_val: Variant) -> void:
	_backdrop_active = false
	if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
	if world_env and world_env.environment:
		var c := _to_color(col_val, Color(0.086, 0.125, 0.188, 1.0))
		world_env.environment.background_mode = Environment.BG_COLOR
		world_env.environment.background_color = Color(c.r, c.g, c.b, 1.0)

func set_sky_gradient(top_val: Variant, horizon_val: Variant, bottom_val: Variant = null) -> void:
	_backdrop_active = false
	if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
	if world_env == null or world_env.environment == null:
		return
	var env := world_env.environment
	var top_c := _to_color(top_val, Color(0.08, 0.13, 0.24, 1.0))
	var hor_c := _to_color(horizon_val, Color(0.18, 0.26, 0.40, 1.0))
	var bot_c := _to_color(bottom_val if bottom_val != null else horizon_val, Color(0.06, 0.08, 0.14, 1.0))
	var sky_mat: ProceduralSkyMaterial
	if env.sky != null and env.sky.sky_material is ProceduralSkyMaterial:
		sky_mat = env.sky.sky_material as ProceduralSkyMaterial
	else:
		sky_mat = ProceduralSkyMaterial.new()
		var sky_res := Sky.new()
		sky_res.sky_material = sky_mat
		env.sky = sky_res
	sky_mat.sky_top_color = Color(top_c.r, top_c.g, top_c.b, 1.0)
	sky_mat.sky_horizon_color = Color(hor_c.r, hor_c.g, hor_c.b, 1.0)
	sky_mat.ground_horizon_color = Color(hor_c.r * 0.85, hor_c.g * 0.85, hor_c.b * 0.85, 1.0)
	sky_mat.ground_bottom_color = Color(bot_c.r, bot_c.g, bot_c.b, 1.0)
	sky_mat.sky_curve = 0.22
	sky_mat.ground_curve = 0.14
	sky_mat.sun_angle_max = 0.0
	env.background_mode = Environment.BG_SKY

func set_ridgetop_shader_enabled(enabled_val: Variant) -> void:
	var next_en := bool(enabled_val)
	if ridgetop_shader_enabled == next_en:
		return
	ridgetop_shader_enabled = next_en
	var cull_mask := 0 if ridgetop_shader_enabled else 4294967295
	for pl in point_lights:
		if is_instance_valid(pl):
			pl.light_cull_mask = cull_mask
	if directional_light != null:
		if ridgetop_shader_enabled:
			directional_light.shadow_opacity = 1.0
		else:
			directional_light.shadow_opacity = clampf(float(lighting_state.get("shadow_strength", 0.46)), 0.0, 0.88)
	if ridgetop_shader_enabled and world_env != null and world_env.environment != null:
		world_env.environment.fog_enabled = false
		world_env.environment.fog_sky_affect = 0.0
	# Clear cached templates so subsequent spawns build Ridgetop ShaderMaterials cleanly
	for val in models_cache.values():
		if val is Node and is_instance_valid(val):
			(val as Node).free()
	models_cache.clear()
	_rebuild_lighting_packs()
	_push_lighting_to_shaders()
	if ridgetop_shader_enabled and host_root != null and is_instance_valid(host_root):
		_enable_vertex_colors(host_root)

func _update_sky_cam_uniform() -> void:
	if camera == null or _backdrop_sky_mat == null:
		return
	var vp_sz := Vector2(1280.0, 720.0)
	if get_viewport() != null:
		var rsz := get_viewport().get_visible_rect().size
		if rsz.x > 1.0 and rsz.y > 1.0:
			vp_sz = rsz
	var aspect := maxf(0.2, vp_sz.x / maxf(1.0, vp_sz.y))
	var tan_y := maxf(0.01, tan(deg_to_rad(camera.fov) * 0.5))
	var tan_x := maxf(0.01, tan_y * aspect)
	var b := camera.transform.basis
	var r := b.x / tan_x
	var u := b.y / tan_y
	var f := -b.z
	_backdrop_sky_mat.set_shader_parameter("u_sky_cam", Projection(
		Vector4(r.x, r.y, r.z, 0.0),
		Vector4(u.x, u.y, u.z, 0.0),
		Vector4(f.x, f.y, f.z, 0.0),
		Vector4(0.0, 0.0, 0.0, 1.0)
	))

func set_camera(opts: Dictionary) -> void:
	if camera == null:
		return
	var proj := str(opts.get("projection", "perspective")).to_lower()
	if proj == "orthographic" or proj == "ortho":
		camera.projection = Camera3D.PROJECTION_ORTHOGONAL
		if opts.has("size"):
			camera.size = maxf(0.1, float(opts["size"]))
	else:
		camera.projection = Camera3D.PROJECTION_PERSPECTIVE
		camera.keep_aspect = Camera3D.KEEP_HEIGHT
		if opts.has("fov"):
			camera.fov = clampf(float(opts["fov"]), 5.0, 170.0)
		elif opts.has("fovRad"):
			camera.fov = clampf(rad_to_deg(float(opts["fovRad"])), 5.0, 170.0)
	if opts.has("near"):
		camera.near = maxf(0.01, float(opts["near"]))
	if opts.has("far"):
		camera.far = maxf(camera.near + 0.1, float(opts["far"]))
	var eye := _to_vec3(opts.get("position", opts.get("eye", camera.position)), camera.position)
	if opts.has("target"):
		var tgt := _to_vec3(opts["target"], Vector3.ZERO)
		var up := _to_vec3(opts.get("up", Vector3.UP), Vector3.UP)
		camera.transform = Transform3D(_safe_looking_at(tgt - eye, up), eye)
	else:
		camera.position = eye
	_update_sky_cam_uniform()

func set_lighting(opts: Dictionary) -> void:
	if opts.has("shader"):
		set_ridgetop_shader_enabled(opts["shader"])

	if opts.has("clear") or opts.has("clearColor"):
		set_clear_color(opts.get("clear", opts.get("clearColor")))
	elif opts.has("skyColor") and not opts.has("groundColor"):
		if world_env == null or world_env.environment == null or world_env.environment.background_mode != Environment.BG_SKY:
			set_clear_color(opts["skyColor"])

	if opts.has("direction"):
		var dir := _to_vec3(opts["direction"], Vector3(-0.48, 0.8, 0.36))
		if dir.length_squared() > 1e-8:
			var dir_n := dir.normalized()
			lighting_state["direction"] = dir_n
			if directional_light:
				directional_light.basis = _safe_looking_at(-dir_n, Vector3.UP)

	if opts.has("ambient"):
		var amb := clampf(float(opts["ambient"]), 0.0, 1.0)
		lighting_state["ambient"] = amb
		if world_env and world_env.environment:
			world_env.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
			world_env.environment.ambient_light_energy = amb
		if directional_light and not opts.has("energy"):
			directional_light.light_energy = maxf(0.15, 1.25 - amb * 0.35)

	if opts.has("energy") and directional_light:
		directional_light.light_energy = maxf(0.05 if ridgetop_shader_enabled else 0.0, float(opts["energy"]))

	if opts.has("color"):
		var lc := _to_color(opts["color"], Color.WHITE)
		lighting_state["color"] = lc
		if directional_light:
			directional_light.light_color = Color(lc.r, lc.g, lc.b, 1.0)
		if world_env and world_env.environment and not opts.has("ambientColor"):
			world_env.environment.ambient_light_color = Color(lc.r, lc.g, lc.b, 1.0)

	if opts.has("skyColor") or opts.has("groundColor"):
		var prev_sky: Color = lighting_state["sky_color"] as Color
		var prev_gnd: Color = lighting_state["ground_color"] as Color
		var sky_c := _to_color(opts["skyColor"], prev_sky) if opts.has("skyColor") else prev_sky
		var gnd_c := _to_color(opts["groundColor"], prev_gnd) if opts.has("groundColor") else prev_gnd
		lighting_state["sky_color"] = sky_c
		lighting_state["ground_color"] = gnd_c
		lighting_state["has_hemi"] = true

	if opts.has("toonSteps"):
		var ts := int(opts["toonSteps"])
		lighting_state["toon_steps"] = float(ts) if ts >= 2 else 0.0

	if opts.has("rimColor"):
		lighting_state["rim_color"] = _to_color(opts["rimColor"], Color.WHITE)
	if opts.has("rimStrength"):
		lighting_state["rim_strength"] = clampf(float(opts["rimStrength"]), 0.0, 1.0)
	if opts.has("specularStrength"):
		lighting_state["spec_strength"] = clampf(float(opts["specularStrength"]), 0.0, 1.0)
	if opts.has("specularPower"):
		lighting_state["spec_power"] = clampf(float(opts["specularPower"]), 2.0, 256.0)
	if opts.has("filmicThreshold"):
		lighting_state["filmic_threshold"] = clampf(float(opts["filmicThreshold"]), 0.0, 1.0)
	if opts.has("shadowColor") or opts.has("shadowTint"):
		lighting_state["shadow_color"] = _to_color(opts.get("shadowColor", opts.get("shadowTint")), Color(0.22, 0.28, 0.42, 1.0))

	if opts.has("ambientColor") and world_env and world_env.environment:
		var ac := _to_color(opts["ambientColor"], Color.WHITE)
		world_env.environment.ambient_light_color = Color(ac.r, ac.g, ac.b, 1.0)
	elif opts.has("skyColor") and opts.has("groundColor") and world_env and world_env.environment:
		var sc := _to_color(opts["skyColor"], Color.WHITE)
		var gc := _to_color(opts["groundColor"], Color.WHITE)
		world_env.environment.ambient_light_color = Color(
			clampf(sc.r * 0.68 + gc.r * 0.32, 0.0, 1.0),
			clampf(sc.g * 0.68 + gc.g * 0.32, 0.0, 1.0),
			clampf(sc.b * 0.68 + gc.b * 0.32, 0.0, 1.0),
			1.0
		)

	if opts.has("shadows") and opts["shadows"] is Dictionary and directional_light:
		var sh: Dictionary = opts["shadows"] as Dictionary
		var sh_en := bool(sh.get("enabled", true))
		directional_light.shadow_enabled = sh_en
		if sh.has("strength"):
			lighting_state["shadow_strength"] = clampf(float(sh["strength"]), 0.0, 1.0)
		if sh.has("color"):
			lighting_state["shadow_color"] = _to_color(sh["color"], Color(0.22, 0.28, 0.42, 1.0))
		if sh_en:
			directional_light.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
			if ridgetop_shader_enabled:
				directional_light.shadow_opacity = 1.0
			elif sh.has("strength"):
				directional_light.shadow_opacity = clampf(float(sh["strength"]), 0.0, 0.88)
			if sh.has("extent"):
				directional_light.directional_shadow_max_distance = maxf(12.0, float(sh["extent"]) * 2.4)

	if opts.has("fogColor") or opts.has("fog_color"):
		var fc := _to_color(opts.get("fogColor", opts.get("fog_color")), Color(0.5, 0.6, 0.7, 1.0))
		lighting_state["fog_color"] = fc
		if world_env and world_env.environment:
			world_env.environment.fog_light_color = Color(fc.r, fc.g, fc.b, 1.0)

	if opts.has("fogNear") or opts.has("fog_near") or opts.has("fogFar") or opts.has("fog_far"):
		var fnear := float(opts.get("fogNear", opts.get("fog_near", lighting_state.get("fog_near", 0.0))))
		var ffar := float(opts.get("fogFar", opts.get("fog_far", lighting_state.get("fog_far", 0.0))))
		var enabled := ffar > fnear and ffar > 0.0
		lighting_state["fog_near"] = fnear
		lighting_state["fog_far"] = ffar
		lighting_state["fog_enabled"] = enabled
		if world_env and world_env.environment:
			var env := world_env.environment
			env.fog_sky_affect = 0.0
			env.fog_enabled = enabled and not ridgetop_shader_enabled
			if enabled and not ridgetop_shader_enabled:
				env.fog_mode = Environment.FOG_MODE_DEPTH
				env.fog_density = 1.0
				env.fog_depth_curve = 1.0
				env.fog_depth_begin = maxf(0.0, fnear)
				env.fog_depth_end = maxf(env.fog_depth_begin + 0.01, ffar)
				env.fog_light_color = lighting_state["fog_color"] as Color
				env.fog_light_energy = 1.0

	if opts.has("points") and opts["points"] is Array:
		var pts: Array = opts["points"] as Array
		var count := mini(MAX_POINT_LIGHTS, pts.size())
		lighting_state["active_points"] = count
		var p_pos_arr: Array = lighting_state["point_pos"] as Array
		var p_col_arr: Array = lighting_state["point_col"] as Array
		var cull_mask := 0 if ridgetop_shader_enabled else 4294967295
		for i in range(point_lights.size()):
			var pl: OmniLight3D = point_lights[i]
			pl.light_cull_mask = cull_mask
			if i < count and pts[i] is Dictionary:
				var pt: Dictionary = pts[i] as Dictionary
				var ppos := _to_vec3(pt.get("position", Vector3.ZERO), Vector3.ZERO)
				var pc := _to_color(pt.get("color", Color.WHITE), Color.WHITE)
				var rad := maxf(0.05, float(pt.get("radius", 4.0)))
				var inten := maxf(0.0, float(pt.get("intensity", 1.0)))
				pl.visible = true
				pl.position = ppos
				pl.light_color = Color(pc.r, pc.g, pc.b, 1.0)
				pl.omni_range = rad
				pl.light_energy = inten
				p_pos_arr[i] = Vector4(ppos.x, ppos.y, ppos.z, 1.0 / (rad * rad))
				p_col_arr[i] = Vector4(pc.r, pc.g, pc.b, inten)
			else:
				pl.visible = false
				p_pos_arr[i] = Vector4.ZERO
				p_col_arr[i] = Vector4.ZERO

	_rebuild_lighting_packs()
	if ridgetop_shader_enabled:
		_push_lighting_to_shaders()
	if _backdrop_active and _backdrop_mat != null and _backdrop_shader_name != "":
		_apply_shader_uniform(_backdrop_mat, _backdrop_shader_name, "uSunDir", lighting_state["direction"])
		if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
			_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE

# ==============================================================================
# PRIMITIVE MESHES, MATERIALS & INSTANCED / POOLED BATCHES
# ==============================================================================

func get_primitive_mesh(kind: String) -> Mesh:
	var key := kind.to_lower()
	if mesh_cache.has(key):
		return mesh_cache[key] as Mesh
	var m: Mesh
	if key == "sphere":
		var sm := SphereMesh.new()
		sm.radius = 0.5
		sm.height = 1.0
		sm.radial_segments = 12
		sm.rings = 6
		m = sm
	elif key == "cylinder" or key == "drum":
		var cm := CylinderMesh.new()
		cm.top_radius = 0.5
		cm.bottom_radius = 0.5
		cm.height = 1.0
		cm.radial_segments = 10
		m = cm
	elif key == "cone":
		var cone := CylinderMesh.new()
		cone.top_radius = 0.0
		cone.bottom_radius = 0.5
		cone.height = 1.0
		cone.radial_segments = 10
		m = cone
	elif key == "octahedron":
		m = _build_octahedron_mesh()
	elif key == "disc" or key == "shadow_disc":
		m = _build_disc_mesh(12)
	elif key == "prism":
		var pm := PrismMesh.new()
		pm.size = Vector3.ONE
		m = pm
	else:
		var bm := BoxMesh.new()
		bm.size = Vector3.ONE
		m = bm
	mesh_cache[key] = m
	return m

func _build_octahedron_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var verts := [
		Vector3(0.0, 1.0, 0.0), Vector3(1.0, 0.0, 0.0), Vector3(0.0, 0.0, 1.0),
		Vector3(-1.0, 0.0, 0.0), Vector3(0.0, 0.0, -1.0), Vector3(0.0, -1.0, 0.0)
	]
	var faces := [
		[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
		[5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]
	]
	for f in faces:
		var a: Vector3 = verts[int(f[0])]
		var b: Vector3 = verts[int(f[1])]
		var c: Vector3 = verts[int(f[2])]
		var n := (c - a).cross(b - a).normalized()
		st.set_normal(n)
		st.add_vertex(a)
		st.set_normal(n)
		st.add_vertex(b)
		st.set_normal(n)
		st.add_vertex(c)
	return st.commit()

func _build_disc_mesh(sides: int = 12) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var segs := maxi(3, sides)
	for i in range(segs):
		var a0 := TAU * float(i) / float(segs)
		var a1 := TAU * float((i + 1) % segs) / float(segs)
		var p0 := Vector3.ZERO
		var p1 := Vector3(cos(a0), 0.0, sin(a0))
		var p2 := Vector3(cos(a1), 0.0, sin(a1))
		st.set_normal(Vector3.UP)
		st.add_vertex(p0)
		st.set_normal(Vector3.UP)
		st.add_vertex(p1)
		st.set_normal(Vector3.UP)
		st.add_vertex(p2)
	return st.commit()

func _extract_first_mesh(node: Node) -> Mesh:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh != null:
			return mi.mesh
	for child in node.get_children():
		var found := _extract_first_mesh(child)
		if found != null:
			return found
	return null

func resolve_mesh(mesh_spec: Variant) -> Mesh:
	if mesh_spec is Mesh:
		return mesh_spec as Mesh
	var raw_key := str(mesh_spec)
	var key := raw_key.to_lower()
	if mesh_cache.has(key):
		return mesh_cache[key] as Mesh
	if key == "sphere" or key == "cylinder" or key == "drum" or key == "cone" or key == "octahedron" or key == "disc" or key == "shadow_disc" or key == "prism" or key == "box":
		return get_primitive_mesh(key)
	var tpl = load_model_template(raw_key)
	if tpl is PackedScene:
		var inst := (tpl as PackedScene).instantiate()
		if inst != null:
			_enable_vertex_colors(inst)
			var m_ps := _extract_first_mesh(inst)
			inst.free()
			if m_ps != null:
				mesh_cache[key] = m_ps
				return m_ps
	elif tpl is Node:
		var m_nd := _extract_first_mesh(tpl as Node)
		if m_nd != null:
			mesh_cache[key] = m_nd
			return m_nd
	return get_primitive_mesh(key)

func _rebuild_lighting_packs() -> void:
	var dir: Vector3 = lighting_state["direction"] as Vector3
	var amb := float(lighting_state["ambient"])
	var sun_c: Color = lighting_state["color"] as Color
	var pt_cnt := float(int(lighting_state["active_points"]))
	var sky_c: Color = lighting_state["sky_color"] as Color
	var has_hemi := 1.0 if bool(lighting_state["has_hemi"]) else 0.0
	var gnd_c: Color = lighting_state["ground_color"] as Color
	var toon_s := float(lighting_state["toon_steps"])
	_env_pack = Projection(
		Vector4(dir.x, dir.y, dir.z, amb),
		Vector4(sun_c.r, sun_c.g, sun_c.b, pt_cnt),
		Vector4(sky_c.r, sky_c.g, sky_c.b, has_hemi),
		Vector4(gnd_c.r, gnd_c.g, gnd_c.b, toon_s)
	)

	var rim_c: Color = lighting_state["rim_color"] as Color
	var rim_s := float(lighting_state["rim_strength"])
	var fog_c: Color = lighting_state["fog_color"] as Color
	var fnear := float(lighting_state["fog_near"])
	var ffar := float(lighting_state["fog_far"])
	var fog_en := bool(lighting_state["fog_enabled"])
	var inv_fog := (1.0 / maxf(0.01, ffar - fnear)) if fog_en else 0.0
	var spec_s := float(lighting_state["spec_strength"])
	var spec_p := float(lighting_state["spec_power"])
	var film_t := float(lighting_state["filmic_threshold"])
	var sh_c: Color = lighting_state["shadow_color"] as Color
	var sh_s := float(lighting_state["shadow_strength"]) if (directional_light == null or directional_light.shadow_enabled) else 0.0
	_fx_pack = Projection(
		Vector4(rim_c.r, rim_c.g, rim_c.b, rim_s),
		Vector4(fog_c.r, fog_c.g, fog_c.b, fnear),
		Vector4(inv_fog, spec_s, spec_p, film_t),
		Vector4(sh_c.r, sh_c.g, sh_c.b, sh_s)
	)

	var p_pos_arr: Array = lighting_state["point_pos"] as Array
	var p_col_arr: Array = lighting_state["point_col"] as Array
	_point_pos_pack = Projection(
		p_pos_arr[0] as Vector4,
		p_pos_arr[1] as Vector4,
		p_pos_arr[2] as Vector4,
		p_pos_arr[3] as Vector4
	)
	_point_col_pack = Projection(
		p_col_arr[0] as Vector4,
		p_col_arr[1] as Vector4,
		p_col_arr[2] as Vector4,
		p_col_arr[3] as Vector4
	)

func _apply_packs_to_shader_mat(sm: ShaderMaterial) -> void:
	sm.set_shader_parameter("u_env_pack", _env_pack)
	sm.set_shader_parameter("u_fx_pack", _fx_pack)
	sm.set_shader_parameter("u_point_pos", _point_pos_pack)
	sm.set_shader_parameter("u_point_col", _point_col_pack)

func _register_rt_shader_material(sm: ShaderMaterial) -> void:
	if sm == null:
		return
	_apply_packs_to_shader_mat(sm)
	_rt_shader_materials.append(weakref(sm))

func _push_lighting_to_shaders() -> void:
	var write_idx := 0
	for i in range(_rt_shader_materials.size()):
		var wref: WeakRef = _rt_shader_materials[i]
		var obj = wref.get_ref()
		if obj is ShaderMaterial:
			_apply_packs_to_shader_mat(obj as ShaderMaterial)
			_rt_shader_materials[write_idx] = wref
			write_idx += 1
	if write_idx < _rt_shader_materials.size():
		_rt_shader_materials.resize(write_idx)

func _build_ridgetop_shade_core_glsl() -> String:
	var lines := PackedStringArray([
		"uniform mat4 u_env_pack;",
		"uniform mat4 u_fx_pack;",
		"uniform mat4 u_point_pos;",
		"uniform mat4 u_point_col;",
		"uniform vec4 u_base_albedo = vec4(1.0);",
		"uniform vec4 u_tint = vec4(1.0);",
		"uniform vec4 u_flash = vec4(0.0);",
		"uniform float u_unlit = 0.0;",
		"varying vec3 v_world_pos;",
		"varying vec3 v_world_normal;",
		"varying vec3 v_albedo;",
		"varying float v_alpha;",
		"varying float v_clip_w;",
		"varying flat vec3 v_view_dir;",
		"vec3 rt_srgb_to_linear(vec3 c) {",
		"	vec3 cs = clamp(c, 0.0, 1.0);",
		"	return mix(cs / 12.92, pow((cs + vec3(0.055)) / 1.055, vec3(2.4)), step(vec3(0.04045), cs));",
		"}",
		"vec3 rt_filmic_shoulder(vec3 col, float t) {",
		"	if (t <= 0.0 || t >= 1.0) return min(vec3(1.0), col);",
		"	float span = 1.0 - t;",
		"	vec3 over = max(col - vec3(t), vec3(0.0));",
		"	vec3 compressed = vec3(t) + span * (over / (over + vec3(span)));",
		"	return mix(col, compressed, step(vec3(t), col));",
		"}",
		"vec3 rt_eval_surface(vec3 N, float atten_val, bool use_shadow, bool is_additive, vec2 frag_xy) {",
		"	vec3 sun_dir = u_env_pack[0].xyz;",
		"	float amb = u_env_pack[0].w;",
		"	vec3 sun_col = u_env_pack[1].xyz;",
		"	int pt_count = int(u_env_pack[1].w + 0.5);",
		"	vec3 sky_col = u_env_pack[2].xyz;",
		"	float has_hemi = u_env_pack[2].w;",
		"	vec3 gnd_col = u_env_pack[3].xyz;",
		"	float toon_steps = u_env_pack[3].w;",
		"	float raw_ndotl = dot(N, sun_dir);",
		"	float diff = max(0.0, raw_ndotl);",
		"	bool is_toon = toon_steps >= 2.0;",
		"	if (is_toon) {",
		"		diff = floor(diff * toon_steps + 0.5) / toon_steps;",
		"	}",
		"	vec3 lit;",
		"	if (has_hemi > 0.5) {",
		"		vec3 hemi = mix(gnd_col, sky_col, N.y * 0.5 + 0.5);",
		"		float bounce = max(0.0, -raw_ndotl) * 0.14;",
		"		float cavity = 1.0 - 0.14 * max(0.0, -N.y) * (1.0 - diff * 0.6);",
		"		lit = (hemi * (amb * 1.25) + gnd_col * (bounce * amb)) * cavity + sun_col * ((1.0 - amb * 0.85) * diff);",
		"	} else {",
		"		lit = sun_col * (amb + (1.0 - amb) * diff);",
		"	}",
		"	if (u_fx_pack[0].w > 0.0) {",
		"		float fres = 1.0 - abs(dot(N, v_view_dir));",
		"		float up_mask = 0.45 + 0.55 * max(0.0, N.y);",
		"		lit += u_fx_pack[0].rgb * (u_fx_pack[0].w * fres * fres * up_mask);",
		"	}",
		"	for (int i = 0; i < 4; i++) {",
		"		if (i >= pt_count) break;",
		"		vec3 to_l = u_point_pos[i].xyz - v_world_pos;",
		"		float d_sq = dot(to_l, to_l);",
		"		float att = max(0.0, 1.0 - d_sq * u_point_pos[i].w);",
		"		if (att > 0.0) {",
		"			vec3 ldir = to_l * inversesqrt(max(d_sq, 1e-5));",
		"			lit += u_point_col[i].rgb * (u_point_col[i].w * att * att * max(0.25, dot(N, ldir)));",
		"		}",
		"	}",
		"	float sh_factor = 1.0;",
		"	float sh_amt = 0.0;",
		"	if (use_shadow && u_fx_pack[3].w > 0.001) {",
		"		float sh_recv = max(0.0, 1.0 - u_unlit) * smoothstep(0.02, 0.22, raw_ndotl);",
		"		float occ = (1.0 - clamp(atten_val, 0.0, 1.0)) * sh_recv;",
		"		sh_amt = occ * u_fx_pack[3].w;",
		"		sh_factor = 1.0 - occ;",
		"	}",
		"	vec3 lit_rgb = v_albedo * lit;",
		"	if (sh_amt > 0.0) {",
		"		lit_rgb = mix(lit_rgb, lit_rgb * u_fx_pack[3].rgb, sh_amt);",
		"	}",
		"	if (u_fx_pack[2].y > 0.0 && !is_toon && u_unlit < 0.999 && raw_ndotl > 0.0) {",
		"		vec3 hv = sun_dir + v_view_dir;",
		"		float h_sq = dot(hv, hv);",
		"		if (h_sq > 1e-6) {",
		"			vec3 H = hv * inversesqrt(h_sq);",
		"			lit_rgb += sun_col * (pow(max(dot(N, H), 0.0), max(u_fx_pack[2].z, 1.0)) * u_fx_pack[2].y * sh_factor);",
		"		}",
		"	}",
		"	vec3 base_rgb = mix(rt_filmic_shoulder(lit_rgb, u_fx_pack[2].w), min(vec3(1.0), v_albedo), u_unlit);",
		"	if (u_flash.w > 0.001) {",
		"		base_rgb = clamp(mix(base_rgb, u_flash.rgb, min(1.0, u_flash.w * 0.52)) + u_flash.rgb * (u_flash.w * 0.36), 0.0, 1.0);",
		"	}",
		"	float fog_t = u_fx_pack[2].x > 0.0 ? clamp((v_clip_w - u_fx_pack[1].w) * u_fx_pack[2].x, 0.0, 1.0) : 0.0;",
		"	if (is_additive) {",
		"		return rt_srgb_to_linear(base_rgb * (1.0 - fog_t * 0.65));",
		"	}",
		"	float dither = (fract(52.9829189 * fract(dot(frag_xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.00392157;",
		"	return rt_srgb_to_linear(clamp(mix(base_rgb, u_fx_pack[1].rgb, fog_t) + dither, 0.0, 1.0));",
		"}",
		"void vertex() {",
		"	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;",
		"	v_world_normal = normalize(MODEL_NORMAL_MATRIX * NORMAL);",
		"	vec4 vp = VIEW_MATRIX * vec4(v_world_pos, 1.0);",
		"	v_clip_w = -vp.z;",
		"	v_view_dir = normalize(INV_VIEW_MATRIX[2].xyz);",
		"	v_albedo = COLOR.rgb * u_base_albedo.rgb * u_tint.rgb;",
		"	v_alpha = COLOR.a * u_base_albedo.a * u_tint.a;",
		"}"
	])
	return "\n".join(lines)

func _get_ridgetop_spatial_shader(variant_key: String) -> Shader:
	if _rt_spatial_shaders.has(variant_key):
		return _rt_spatial_shaders[variant_key] as Shader
	var core := _build_ridgetop_shade_core_glsl()
	var code := ""
	if variant_key == "additive":
		code = "shader_type spatial;\nrender_mode unshaded, fog_disabled, shadows_disabled, blend_add, depth_draw_never, cull_disabled;\n" + core + "\nvoid fragment() {\n  vec3 n_val = dot(v_world_normal, v_world_normal) > 1e-8 ? normalize(v_world_normal) : vec3(0.0, 1.0, 0.0);\n  ALBEDO = rt_eval_surface(n_val, 1.0, false, true, FRAGCOORD.xy);\n  ALPHA = v_alpha;\n}\n"
	elif variant_key == "alpha":
		code = "shader_type spatial;\nrender_mode unshaded, fog_disabled, shadows_disabled, blend_mix, depth_draw_never, cull_disabled;\n" + core + "\nvoid fragment() {\n  vec3 n_val = dot(v_world_normal, v_world_normal) > 1e-8 ? normalize(v_world_normal) : vec3(0.0, 1.0, 0.0);\n  ALBEDO = rt_eval_surface(n_val, 1.0, false, false, FRAGCOORD.xy);\n  ALPHA = v_alpha;\n}\n"
	elif variant_key == "opaque_unlit_heavy":
		code = "shader_type spatial;\nrender_mode unshaded, fog_disabled, shadows_disabled;\n" + core + "\nvoid fragment() {\n  vec3 n_val = dot(v_world_normal, v_world_normal) > 1e-8 ? normalize(v_world_normal) : vec3(0.0, 1.0, 0.0);\n  ALBEDO = rt_eval_surface(n_val, 1.0, false, false, FRAGCOORD.xy);\n}\n"
	else:
		code = "shader_type spatial;\nrender_mode ambient_light_disabled, fog_disabled, specular_disabled;\n" + core + "\nvoid fragment() {\n  ALBEDO = vec3(1.0);\n}\nvoid light() {\n  if (LIGHT_IS_DIRECTIONAL) {\n    vec3 n_val = dot(v_world_normal, v_world_normal) > 1e-8 ? normalize(v_world_normal) : vec3(0.0, 1.0, 0.0);\n    DIFFUSE_LIGHT = rt_eval_surface(n_val, ATTENUATION, true, false, FRAGCOORD.xy);\n  }\n}\n"
	var sh := Shader.new()
	sh.code = code
	_rt_spatial_shaders[variant_key] = sh
	return sh

func _resolve_shader_variant(blend: String, unlit: float) -> String:
	var mode := blend.to_lower()
	if mode == "additive":
		return "additive"
	if mode == "alpha":
		return "alpha"
	if unlit > 0.65:
		return "opaque_unlit_heavy"
	return "opaque_lit"

func _get_or_create_shared_rt_material(col: Color, unlit: float, blend: String) -> ShaderMaterial:
	var mode := blend.to_lower()
	var key := "%d:%d:%d:%d:%d:%s" % [
		int(round(col.r * 1000.0)),
		int(round(col.g * 1000.0)),
		int(round(col.b * 1000.0)),
		int(round(col.a * 1000.0)),
		int(round(unlit * 100.0)),
		mode
	]
	if _rt_shared_materials.has(key):
		return _rt_shared_materials[key] as ShaderMaterial
	var sm := ShaderMaterial.new()
	var v_key := _resolve_shader_variant(mode, unlit)
	sm.shader = _get_ridgetop_spatial_shader(v_key)
	sm.set_shader_parameter("u_base_albedo", Vector4(col.r, col.g, col.b, col.a))
	sm.set_shader_parameter("u_tint", Vector4(1.0, 1.0, 1.0, 1.0))
	sm.set_shader_parameter("u_flash", Vector4(0.0, 0.0, 0.0, 0.0))
	sm.set_shader_parameter("u_unlit", clampf(unlit, 0.0, 1.0))
	sm.set_meta("__rt_base_albedo", col)
	sm.set_meta("__rt_unlit", clampf(unlit, 0.0, 1.0))
	sm.set_meta("__rt_blend", mode)
	_register_rt_shader_material(sm)
	_rt_shared_materials[key] = sm
	return sm

func create_material(blend: String = "opaque", col: Color = Color.WHITE, unlit: float = 0.0, use_vertex_color: bool = false) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.roughness = 0.92
	mat.metallic = 0.0
	mat.vertex_color_use_as_albedo = use_vertex_color
	var base_c := Color.WHITE if use_vertex_color else col
	mat.set_meta("__rt_base_albedo", base_c)
	mat.set_meta("__rt_unlit", clampf(unlit, 0.0, 1.0))
	var mode := blend.to_lower()
	if mode == "additive":
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
		mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
		mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		mat.cull_mode = BaseMaterial3D.CULL_DISABLED
		mat.albedo_color = base_c
	elif mode == "alpha":
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.blend_mode = BaseMaterial3D.BLEND_MODE_MIX
		mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
		if unlit >= 0.85:
			mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		mat.albedo_color = base_c
	else:
		mat.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
		mat.blend_mode = BaseMaterial3D.BLEND_MODE_MIX
		if unlit >= 0.85:
			mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
			mat.albedo_color = base_c
		elif unlit > 0.02 and not use_vertex_color:
			var lit_w := 1.0 - unlit
			mat.albedo_color = Color(base_c.r * lit_w, base_c.g * lit_w, base_c.b * lit_w, base_c.a)
		else:
			mat.albedo_color = base_c
	if unlit > 0.02 and mat.shading_mode != BaseMaterial3D.SHADING_MODE_UNSHADED and not use_vertex_color:
		mat.emission_enabled = true
		mat.emission = Color(base_c.r, base_c.g, base_c.b, 1.0)
		mat.emission_energy_multiplier = unlit
	return mat

func _create_runtime_material(blend: String, col: Color, unlit: float, use_vertex_color: bool, unique_instance: bool = false) -> Material:
	if ridgetop_shader_enabled:
		var base_c := Color.WHITE if use_vertex_color else col
		var shared := _get_or_create_shared_rt_material(base_c, unlit, blend)
		if unique_instance:
			var dup := shared.duplicate() as ShaderMaterial
			dup.set_meta("__rt_base_albedo", base_c)
			dup.set_meta("__rt_unlit", clampf(unlit, 0.0, 1.0))
			dup.set_meta("__rt_blend", blend.to_lower())
			_register_rt_shader_material(dup)
			return dup
		return shared
	return create_material(blend, col, unlit, use_vertex_color)

func _resolve_parent(parent_val: Variant) -> Node:
	if parent_val is Node and is_instance_valid(parent_val):
		return parent_val as Node
	return host_root if host_root != null else self

func create_batch(mesh_spec: Variant, blend: String = "opaque", capacity_val: Variant = 64, is_unlit_val: Variant = false, parent_node: Variant = null) -> InstancedBatch:
	var m := resolve_mesh(mesh_spec)
	var is_unlit := bool(is_unlit_val)
	var mat := _create_runtime_material(blend, Color.WHITE, 1.0 if is_unlit else 0.0, true, false)
	var target_parent := _resolve_parent(parent_node)
	var batch := InstancedBatch.new(m, mat, blend.to_lower(), is_unlit, int(capacity_val), target_parent)
	_batches.append(batch)
	return batch

func create_mesh_pool(mesh_spec: Variant, blend: String = "opaque", unlit_val: Variant = 0.0, parent_node: Variant = null) -> MeshInstancePool:
	var m := resolve_mesh(mesh_spec)
	var u := float(unlit_val)
	var mat := _create_runtime_material(blend, Color.WHITE, u, false, false)
	var target_parent := _resolve_parent(parent_node)
	var pool := MeshInstancePool.new(m, mat, blend.to_lower(), u, target_parent, self)
	_pools.append(pool)
	return pool

# ==============================================================================
# HIERARCHICAL RIG & ANIMATION BRIDGE (matches framework/animation.ts createRig)
# ==============================================================================

func create_rig(joint_defs: Array, parent_node: Variant = null) -> RigInstance:
	var target_parent := _resolve_parent(parent_node)
	var rig := RigInstance.new(target_parent)
	var by_id: Dictionary = {}
	for jd_val in joint_defs:
		if jd_val is Dictionary:
			var jd: Dictionary = jd_val as Dictionary
			var jid := str(jd.get("id", ""))
			if jid != "" and not by_id.has(jid):
				by_id[jid] = jd

	var visited: Dictionary = {}
	var topo: Array[String] = []
	for jid_key in by_id.keys():
		_visit_rig_joint(str(jid_key), by_id, visited, topo)

	for jid in topo:
		var jd: Dictionary = by_id[jid] as Dictionary
		var pid := str(jd.get("parent", ""))
		var jnode := Node3D.new()
		jnode.name = sanitize_asset_name(jid)
		var piv := _to_vec3(jd.get("pivot", Vector3.ZERO), Vector3.ZERO)
		jnode.position = piv
		if pid != "" and rig.joints.has(pid):
			(rig.joints[pid] as Node3D).add_child(jnode)
		else:
			rig.root.add_child(jnode)
			pid = ""
		rig.joints[jid] = jnode
		rig.pivots[jid] = piv
		rig.parent_ids[jid] = pid
		rig.order.append(jid)

		var parts_val = jd.get("parts", [])
		if parts_val is Array:
			for part_val in parts_val as Array:
				if not (part_val is Dictionary):
					continue
				var part: Dictionary = part_val as Dictionary
				var part_pos := _to_vec3(part.get("position", Vector3.ZERO), Vector3.ZERO)
				var part_scl := _to_scale_vec3(part.get("scale", Vector3.ONE), Vector3.ONE)
				var part_rot := InstancedBatch._coerce_quat(part.get("rotation", Quaternion.IDENTITY))
				if part.has("model"):
					var spawned := spawn_model(str(part["model"]), part_pos, jnode)
					if spawned:
						spawned.quaternion = part_rot
						spawned.scale = part_scl
				else:
					var mi := MeshInstance3D.new()
					mi.mesh = resolve_mesh(part.get("mesh", "box"))
					var col := _to_color(part.get("color", Color.WHITE), Color.WHITE)
					var blend := str(part.get("blend", "opaque"))
					var unlit_v := float(part.get("unlit", 0.0))
					mi.material_override = _create_runtime_material(blend, col, unlit_v, false, false)
					if unlit_v > 0.65 or blend.to_lower() != "opaque":
						mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
					mi.position = part_pos
					mi.quaternion = part_rot
					mi.scale = part_scl
					jnode.add_child(mi)

	rig.apply_poses({})
	_rigs.append(rig)
	return rig

func _visit_rig_joint(jid: String, by_id: Dictionary, visited: Dictionary, topo: Array[String]) -> void:
	var state := int(visited.get(jid, 0))
	if state == 2 or state == 1:
		return
	visited[jid] = 1
	var jd: Dictionary = by_id[jid] as Dictionary
	var pid := str(jd.get("parent", ""))
	if pid != "" and by_id.has(pid):
		_visit_rig_joint(pid, by_id, visited, topo)
	visited[jid] = 2
	topo.append(jid)

# ==============================================================================
# POOLED 3D PARTICLE BRIDGE (matches framework/animation.ts createParticles)
# ==============================================================================

func create_particles(max_particles_val: Variant = 240, parent_node: Variant = null) -> ParticleSystem:
	var target_parent := _resolve_parent(parent_node)
	var ps := ParticleSystem.new(self, int(max_particles_val), target_parent)
	_particle_systems.append(ps)
	return ps

# ==============================================================================
# MULTI-BUS SOUNDSCAPE & AUDIO BRIDGE (Master, Music, SFX, Ambience)
# ==============================================================================

func ensure_audio_buses() -> void:
	for bus_name in ["Music", "SFX", "Ambience"]:
		if AudioServer.get_bus_index(bus_name) < 0:
			var idx := AudioServer.bus_count
			AudioServer.add_bus(idx)
			AudioServer.set_bus_name(idx, bus_name)
			AudioServer.set_bus_send(idx, "Master")

	var music_idx := AudioServer.get_bus_index("Music")
	if music_idx >= 0:
		if AudioServer.get_bus_effect_count(music_idx) == 0:
			_music_filter = AudioEffectLowPassFilter.new()
			_music_filter.cutoff_hz = 1800.0
			AudioServer.add_bus_effect(music_idx, _music_filter)
		elif AudioServer.get_bus_effect(music_idx, 0) is AudioEffectLowPassFilter:
			_music_filter = AudioServer.get_bus_effect(music_idx, 0) as AudioEffectLowPassFilter

	var amb_idx := AudioServer.get_bus_index("Ambience")
	if amb_idx >= 0:
		if AudioServer.get_bus_effect_count(amb_idx) == 0:
			_ambience_filter = AudioEffectLowPassFilter.new()
			_ambience_filter.cutoff_hz = 2400.0
			AudioServer.add_bus_effect(amb_idx, _ambience_filter)
		elif AudioServer.get_bus_effect(amb_idx, 0) is AudioEffectLowPassFilter:
			_ambience_filter = AudioServer.get_bus_effect(amb_idx, 0) as AudioEffectLowPassFilter

	set_bus_volume("Master", master_volume if sound_enabled else 0.0)
	set_bus_volume("Music", music_volume if (sound_enabled and music_enabled) else 0.0)
	set_bus_volume("SFX", sfx_volume)
	set_bus_volume("Ambience", ambience_volume)

func set_bus_volume(bus_name: String, linear: float) -> void:
	var idx := AudioServer.get_bus_index(bus_name)
	if idx < 0:
		return
	var v := clampf(linear, 0.0, 2.0)
	if v <= 0.0005:
		AudioServer.set_bus_mute(idx, true)
		AudioServer.set_bus_volume_db(idx, -80.0)
	else:
		AudioServer.set_bus_mute(idx, false)
		AudioServer.set_bus_volume_db(idx, linear_to_db(v))

func set_muted(muted: bool) -> void:
	sound_enabled = not muted
	var master_idx := AudioServer.get_bus_index("Master")
	if master_idx >= 0:
		AudioServer.set_bus_mute(master_idx, muted)
		if not muted:
			AudioServer.set_bus_volume_db(master_idx, linear_to_db(maxf(0.001, master_volume)))

func is_muted() -> bool:
	return not sound_enabled

func set_music_enabled(enabled: bool) -> void:
	music_enabled = enabled
	set_bus_volume("Music", music_volume if (sound_enabled and music_enabled) else 0.0)

func is_music_enabled() -> bool:
	return music_enabled

func set_music_volume(linear: float) -> void:
	music_volume = maxf(0.0, linear)
	set_bus_volume("Music", music_volume if (sound_enabled and music_enabled) else 0.0)

func set_music_filter(cutoff_hz: float) -> void:
	if _music_filter:
		_music_filter.cutoff_hz = clampf(cutoff_hz, 40.0, 20000.0)

func set_ambience_volume(linear: float) -> void:
	ambience_volume = maxf(0.0, linear)
	set_bus_volume("Ambience", ambience_volume)

func set_ambience_filter(cutoff_hz: float) -> void:
	if _ambience_filter:
		_ambience_filter.cutoff_hz = clampf(cutoff_hz, 40.0, 20000.0)

func _get_pink_noise_stream() -> AudioStreamWAV:
	if _pink_noise_stream != null:
		return _pink_noise_stream
	var sample_rate := 22050
	var count := 11025
	var bytes := PackedByteArray()
	bytes.resize(count * 2)
	var b0 := 0.0
	var b1 := 0.0
	var b2 := 0.0
	var rng := RandomNumberGenerator.new()
	rng.seed = 4201337
	for i in range(count):
		var white := rng.randf_range(-1.0, 1.0)
		b0 = 0.997 * b0 + white * 0.029
		b1 = 0.985 * b1 + white * 0.032
		b2 = 0.950 * b2 + white * 0.048
		var sample := clampf((b0 + b1 + b2 + white * 0.18) * 0.55, -1.0, 1.0)
		bytes.encode_s16(i * 2, int(round(sample * 32767.0)))
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = sample_rate
	wav.stereo = false
	wav.loop_mode = AudioStreamWAV.LOOP_FORWARD
	wav.loop_begin = 0
	wav.loop_end = count
	wav.data = bytes
	_pink_noise_stream = wav
	return wav

func register_ambient_bed(bed_id: String, opts: Dictionary = {}) -> void:
	var safe_id := sanitize_asset_name(bed_id)
	if safe_id == "":
		return
	var bus_name := "AmbBed_" + safe_id
	var filter_type := str(opts.get("type", "lowpass")).to_lower()
	var freq := clampf(float(opts.get("frequency", 420.0)), 20.0, 20000.0)
	var q_val := clampf(float(opts.get("q", 0.7)), 0.1, 4.0)
	var gain := clampf(float(opts.get("gain", 0.0)), 0.0, 2.0)

	var bus_idx := AudioServer.get_bus_index(bus_name)
	if bus_idx < 0:
		bus_idx = AudioServer.bus_count
		AudioServer.add_bus(bus_idx)
		AudioServer.set_bus_name(bus_idx, bus_name)
		AudioServer.set_bus_send(bus_idx, "Ambience")

	var filter_fx: AudioEffectFilter = null
	if AudioServer.get_bus_effect_count(bus_idx) > 0 and AudioServer.get_bus_effect(bus_idx, 0) is AudioEffectFilter:
		filter_fx = AudioServer.get_bus_effect(bus_idx, 0) as AudioEffectFilter
	else:
		if filter_type == "bandpass":
			filter_fx = AudioEffectBandPassFilter.new()
		elif filter_type == "highpass":
			filter_fx = AudioEffectHighPassFilter.new()
		else:
			filter_fx = AudioEffectLowPassFilter.new()
		AudioServer.add_bus_effect(bus_idx, filter_fx)
	filter_fx.cutoff_hz = freq
	filter_fx.resonance = q_val

	var player: AudioStreamPlayer
	if ambient_beds.has(bed_id):
		var existing: Dictionary = ambient_beds[bed_id] as Dictionary
		player = existing["player"] as AudioStreamPlayer
	else:
		player = AudioStreamPlayer.new()
		player.name = "AmbBedPlayer_" + safe_id
		player.bus = bus_name
		add_child(player)

	var stream: AudioStream = null
	if opts.has("clip"):
		stream = load_audio(str(opts["clip"]))
	if stream == null:
		stream = _get_pink_noise_stream()
	player.stream = stream

	ambient_beds[bed_id] = {
		"player": player,
		"bus": bus_name,
		"filter": filter_fx,
		"type": filter_type,
		"frequency": freq,
		"gain": gain
	}
	set_ambient_bed(bed_id, { "gain": gain, "frequency": freq })

func _audio_output_active() -> bool:
	# Godot's headless Dummy audio driver never runs mix_step() to reap stopped AudioStreamPlaybacks,
	# which causes leaked AudioStreamPlaybackWAV warnings on exit. Route/decode/configure everything
	# normally, and start actual stream playback only on live mixing audio drivers.
	return AudioServer.get_driver_name() != "Dummy"

func set_ambient_bed(bed_id: String, opts: Dictionary) -> void:
	if not ambient_beds.has(bed_id):
		register_ambient_bed(bed_id, opts)
		return
	var bed: Dictionary = ambient_beds[bed_id] as Dictionary
	var player: AudioStreamPlayer = bed["player"] as AudioStreamPlayer
	var filter_fx: AudioEffectFilter = bed["filter"] as AudioEffectFilter
	if opts.has("frequency"):
		var f := clampf(float(opts["frequency"]), 20.0, 20000.0)
		bed["frequency"] = f
		if filter_fx:
			filter_fx.cutoff_hz = f
	if opts.has("gain"):
		var g := clampf(float(opts["gain"]), 0.0, 2.0)
		bed["gain"] = g
		bed["active"] = g > 0.0005
		if player and is_instance_valid(player):
			if g <= 0.0005:
				player.volume_db = -80.0
				if player.playing:
					player.stop()
			else:
				player.volume_db = linear_to_db(g)
				if _audio_output_active() and not player.playing and player.stream != null:
					player.play()

func get_ambient_bed(bed_id: String) -> Dictionary:
	if ambient_beds.has(bed_id):
		return ambient_beds[bed_id] as Dictionary
	return {}

func load_audio(clip_name: String) -> AudioStream:
	var safe := sanitize_asset_name(clip_name)
	if audio_cache.has(safe):
		return audio_cache[safe] as AudioStream
	var path := "res://assets/audio/%s.wav" % safe
	if ResourceLoader.exists(path):
		var stream = load(path)
		if stream is AudioStream:
			audio_cache[safe] = stream
			return stream as AudioStream
	if FileAccess.file_exists(path):
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() > 44:
			var wav := AudioStreamWAV.new()
			wav.format = AudioStreamWAV.FORMAT_16_BITS
			wav.mix_rate = bytes.decode_u32(24)
			wav.stereo = bytes.decode_u16(22) == 2
			wav.data = bytes.slice(44)
			audio_cache[safe] = wav
			return wav
	return null

func play_sfx(clip_name: String, volume_val: Variant = 1.0, pitch_val: Variant = 1.0, bus_name: String = "SFX") -> bool:
	if not sound_enabled or sfx_players.is_empty():
		return false
	var stream := load_audio(clip_name)
	if stream == null:
		return false
	var volume := float(volume_val)
	var pitch := float(pitch_val)
	var player: AudioStreamPlayer = null
	for p in sfx_players:
		if not p.playing:
			player = p
			break
	if player == null:
		player = sfx_players[_sfx_cursor % sfx_players.size()]
		_sfx_cursor += 1
	player.bus = bus_name if AudioServer.get_bus_index(bus_name) >= 0 else "Master"
	player.stream = stream
	player.volume_db = linear_to_db(maxf(0.0005, volume))
	player.pitch_scale = clampf(pitch, 0.1, 4.0)
	if _audio_output_active():
		player.play()
	return true

# ==============================================================================
# MODEL & COMPILED SCRIPT LOADING HELPERS
# ==============================================================================

func sanitize_asset_name(raw_name: String) -> String:
	var out := ""
	var prev_dash := false
	for i in range(raw_name.length()):
		var code := raw_name.unicode_at(i)
		var ok := (code >= 48 and code <= 57) or (code >= 65 and code <= 90) or (code >= 97 and code <= 122) or code == 45 or code == 95
		if ok:
			out += raw_name.substr(i, 1)
			prev_dash = false
		elif not prev_dash:
			out += "-"
			prev_dash = true
	return out

func _convert_importer_meshes(node: Node) -> void:
	var children := node.get_children()
	for child in children:
		_convert_importer_meshes(child)
		if child.get_class() == "ImporterMeshInstance3D":
			var imp_mesh = child.get("mesh")
			if imp_mesh != null and imp_mesh.has_method("get_mesh"):
				var arr_mesh = imp_mesh.call("get_mesh")
				if arr_mesh is Mesh:
					var mi := MeshInstance3D.new()
					mi.name = child.name
					mi.transform = (child as Node3D).transform
					mi.mesh = arr_mesh as Mesh
					var grand := child.get_children()
					for gc in grand:
						child.remove_child(gc)
						mi.add_child(gc)
					node.remove_child(child)
					node.add_child(mi)
					child.free()

func _recover_glb_surface_props(mat: Material) -> Dictionary:
	if mat is ShaderMaterial:
		var sm := mat as ShaderMaterial
		var bcol: Color = sm.get_meta("__rt_base_albedo") as Color if sm.has_meta("__rt_base_albedo") else Color.WHITE
		var bunlit := float(sm.get_meta("__rt_unlit")) if sm.has_meta("__rt_unlit") else 0.0
		return { "srgb": bcol, "unlit": bunlit }
	if mat is BaseMaterial3D:
		var bm := mat as BaseMaterial3D
		if bm.has_meta("__rt_orig_srgb") and bm.has_meta("__rt_orig_unlit"):
			return {
				"srgb": bm.get_meta("__rt_orig_srgb") as Color,
				"unlit": float(bm.get_meta("__rt_orig_unlit")),
				"texture": bm.albedo_texture,
				"texture_filter": bm.texture_filter,
				"texture_repeat": bm.texture_repeat,
				"transparency": bm.transparency,
				"blend_mode": bm.blend_mode,
				"alpha_scissor_threshold": bm.alpha_scissor_threshold
			}
		var alb := bm.albedo_color
		var alb_lin := alb.srgb_to_linear()
		var em_lin := Color.BLACK
		if bm.emission_enabled:
			var raw_em := bm.emission * bm.emission_energy_multiplier
			em_lin = raw_em.srgb_to_linear()
		var rgb_lin := Color(alb_lin.r + em_lin.r, alb_lin.g + em_lin.g, alb_lin.b + em_lin.b, alb.a)
		var max_rgb := maxf(rgb_lin.r, maxf(rgb_lin.g, rgb_lin.b))
		var max_em := maxf(em_lin.r, maxf(em_lin.g, em_lin.b))
		var u := clampf(max_em / maxf(0.0001, max_rgb), 0.0, 1.0) if bm.emission_enabled else 0.0
		var srgb := rgb_lin.linear_to_srgb()
		srgb.a = alb.a
		return {
			"srgb": srgb,
			"unlit": u,
			"texture": bm.albedo_texture,
			"texture_filter": bm.texture_filter,
			"texture_repeat": bm.texture_repeat,
			"transparency": bm.transparency,
			"blend_mode": bm.blend_mode,
			"alpha_scissor_threshold": bm.alpha_scissor_threshold
		}
	return { "srgb": Color.WHITE, "unlit": 0.0, "texture": null }

func _build_surface_material_from_glb(orig_mat: Material, has_vc: bool) -> Material:
	var props := _recover_glb_surface_props(orig_mat)
	var srgb: Color = props["srgb"] as Color
	var unlit := float(props["unlit"])
	var albedo_tex: Texture2D = props.get("texture", null) as Texture2D
	if ridgetop_shader_enabled and albedo_tex == null:
		return _get_or_create_shared_rt_material(srgb, unlit, "opaque")
	var sm := StandardMaterial3D.new()
	sm.roughness = 0.92
	sm.metallic = 0.0
	sm.vertex_color_use_as_albedo = has_vc
	if albedo_tex != null:
		sm.albedo_texture = albedo_tex
		if props.has("texture_filter"):
			sm.texture_filter = int(props["texture_filter"]) as BaseMaterial3D.TextureFilter
		if props.has("texture_repeat"):
			sm.texture_repeat = bool(props["texture_repeat"])
	if props.has("transparency"):
		sm.transparency = int(props["transparency"]) as BaseMaterial3D.Transparency
	elif srgb.a < 0.999:
		sm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	if props.has("blend_mode"):
		sm.blend_mode = int(props["blend_mode"]) as BaseMaterial3D.BlendMode
	if props.has("alpha_scissor_threshold"):
		sm.alpha_scissor_threshold = float(props["alpha_scissor_threshold"])
	sm.set_meta("__rt_orig_srgb", srgb)
	sm.set_meta("__rt_orig_unlit", unlit)
	sm.set_meta("__rt_base_albedo", srgb)
	sm.set_meta("__rt_unlit", unlit)
	if unlit >= 0.88:
		sm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		sm.albedo_color = srgb
		sm.emission_enabled = false
	elif unlit > 0.02:
		var lit_w := 1.0 - unlit
		sm.albedo_color = Color(srgb.r * lit_w, srgb.g * lit_w, srgb.b * lit_w, srgb.a)
		sm.emission_enabled = true
		sm.emission = Color(srgb.r, srgb.g, srgb.b, 1.0)
		sm.emission_energy_multiplier = unlit
		if albedo_tex != null:
			sm.emission_texture = albedo_tex
	else:
		sm.albedo_color = srgb
		sm.emission_enabled = false
	return sm

func _enable_vertex_colors(node: Node) -> void:
	var is_gl_compat := RenderingServer.get_current_rendering_method() == "gl_compatibility"
	_enable_vertex_colors_inner(node, is_gl_compat)

func _enable_vertex_colors_inner(node: Node, is_gl_compat: bool) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh is ArrayMesh:
			var orig := mi.mesh as ArrayMesh
			var surf_count := orig.get_surface_count()
			var needs_any_srgb := false
			for s in range(surf_count):
				if (orig.surface_get_format(s) & Mesh.ARRAY_FORMAT_COLOR) != 0:
					var orig_mat_check := mi.get_active_material(s)
					var has_tex_check := orig_mat_check is BaseMaterial3D and (orig_mat_check as BaseMaterial3D).albedo_texture != null
					if is_gl_compat or (ridgetop_shader_enabled and not has_tex_check):
						needs_any_srgb = true
						break
			var work_mesh: ArrayMesh = orig
			if needs_any_srgb:
				var key := orig.get_instance_id()
				if _srgb_mesh_cache.has(key):
					work_mesh = _srgb_mesh_cache[key] as ArrayMesh
				else:
					var converted := ArrayMesh.new()
					for s in range(surf_count):
						var has_vc := (orig.surface_get_format(s) & Mesh.ARRAY_FORMAT_COLOR) != 0
						var orig_mat := mi.get_active_material(s)
						var has_tex := orig_mat is BaseMaterial3D and (orig_mat as BaseMaterial3D).albedo_texture != null
						var arrs := orig.surface_get_arrays(s)
						if has_vc and (is_gl_compat or (ridgetop_shader_enabled and not has_tex)):
							var cols: PackedColorArray = arrs[Mesh.ARRAY_COLOR]
							for ci in range(cols.size()):
								cols[ci] = cols[ci].linear_to_srgb()
							arrs[Mesh.ARRAY_COLOR] = cols
						converted.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrs)
						if orig_mat != null:
							converted.surface_set_material(s, orig_mat)
					_srgb_mesh_cache[key] = converted
					work_mesh = converted
				mi.mesh = work_mesh
			var all_unlit_heavy := surf_count > 0
			for s in range(work_mesh.get_surface_count()):
				var has_vc_s := (work_mesh.surface_get_format(s) & Mesh.ARRAY_FORMAT_COLOR) != 0
				var base_mat := mi.get_surface_override_material(s)
				if base_mat == null:
					base_mat = work_mesh.surface_get_material(s)
				var built := _build_surface_material_from_glb(base_mat, has_vc_s)
				mi.set_surface_override_material(s, built)
				var props := _recover_glb_surface_props(base_mat)
				if float(props["unlit"]) <= 0.65:
					all_unlit_heavy = false
			if all_unlit_heavy:
				mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for child in node.get_children():
		_enable_vertex_colors_inner(child, is_gl_compat)

func load_model_template(model_name: String) -> Variant:
	var safe := sanitize_asset_name(model_name)
	if models_cache.has(safe):
		return models_cache[safe]
	var path := "res://assets/models/%s.glb" % safe
	if ResourceLoader.exists(path):
		var packed = load(path)
		if packed is PackedScene:
			models_cache[safe] = packed
			return packed
	# Runtime GLTF loader fallback so fresh exports work immediately without Godot editor --import.
	if FileAccess.file_exists(path):
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() > 0:
			var doc := GLTFDocument.new()
			var state := GLTFState.new()
			if doc.append_from_buffer(bytes, "", state) == OK:
				var scene := doc.generate_scene(state)
				if scene is Node3D:
					_convert_importer_meshes(scene)
					_enable_vertex_colors(scene)
					models_cache[safe] = scene
					return scene
	return null

func spawn_model(model_name: String, pos_val: Variant = Vector3.ZERO, parent_node: Variant = null) -> Node3D:
	var tpl = load_model_template(model_name)
	if tpl == null:
		return null
	var node: Node3D = null
	if tpl is PackedScene:
		node = (tpl as PackedScene).instantiate() as Node3D
		if node != null:
			_enable_vertex_colors(node)
	elif tpl is Node3D:
		node = (tpl as Node3D).duplicate() as Node3D
	if node:
		node.position = _to_vec3(pos_val, Vector3.ZERO)
		var target_parent := _resolve_parent(parent_node)
		target_parent.add_child(node)
	return node

func spawn_model_at(model_name: String, pos_val: Variant, scl_val: Variant = 1.0, rot_val: Variant = 0.0, parent_node: Variant = null) -> Node3D:
	var node := spawn_model(model_name, pos_val, parent_node)
	if node != null:
		node.scale = _to_scale_vec3(scl_val, Vector3.ONE)
		node.quaternion = InstancedBatch._coerce_quat(rot_val)
	return node

func create_group(group_name: String = "Group", parent_node: Variant = null) -> Node3D:
	var g := Node3D.new()
	g.name = sanitize_asset_name(group_name) if group_name != "" else "Group"
	var target_parent := _resolve_parent(parent_node)
	target_parent.add_child(g)
	return g

func set_node_transform(node_val: Variant, pos_val: Variant, scl_val: Variant = 1.0, rot_val: Variant = 0.0) -> void:
	if not (node_val is Node3D) or not is_instance_valid(node_val):
		return
	var node := node_val as Node3D
	node.position = _to_vec3(pos_val, node.position)
	node.scale = _to_scale_vec3(scl_val, Vector3.ONE)
	node.quaternion = InstancedBatch._coerce_quat(rot_val)

func set_node_visible(node_val: Variant, vis_val: Variant) -> void:
	if node_val is Node3D and is_instance_valid(node_val):
		(node_val as Node3D).visible = bool(vis_val)

func free_node(node: Variant) -> void:
	if node is Node and is_instance_valid(node):
		(node as Node).queue_free()

func set_model_tint(node_val: Variant, tint_val: Variant, emission_val: Variant = null, emission_energy_val: Variant = 0.0) -> void:
	if not (node_val is Node) or not is_instance_valid(node_val):
		return
	var node := node_val as Node
	var emission_energy := float(emission_energy_val)
	var tint := _to_color(tint_val, Color.WHITE)
	var has_em := emission_val != null and emission_energy > 0.01
	var em_col := _to_color(emission_val, Color.BLACK) if has_em else Color.BLACK
	_apply_tint_recursive(node, tint, has_em, em_col, emission_energy)

func _apply_tint_recursive(node: Node, tint: Color, has_em: bool, em_col: Color, em_energy: float) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh != null:
			for s in range(mi.mesh.get_surface_count()):
				var active_mat := mi.get_active_material(s)
				if active_mat is ShaderMaterial or ridgetop_shader_enabled:
					var sm: ShaderMaterial = null
					var over_s := mi.get_surface_override_material(s)
					if over_s is ShaderMaterial and over_s.has_meta("__rt_inst_mat"):
						sm = over_s as ShaderMaterial
					elif active_mat is ShaderMaterial:
						sm = (active_mat as ShaderMaterial).duplicate() as ShaderMaterial
						var src_sm := active_mat as ShaderMaterial
						if src_sm.has_meta("__rt_base_albedo"):
							sm.set_meta("__rt_base_albedo", src_sm.get_meta("__rt_base_albedo"))
						if src_sm.has_meta("__rt_unlit"):
							sm.set_meta("__rt_unlit", src_sm.get_meta("__rt_unlit"))
						if src_sm.has_meta("__rt_blend"):
							sm.set_meta("__rt_blend", src_sm.get_meta("__rt_blend"))
						sm.set_meta("__rt_inst_mat", true)
						_register_rt_shader_material(sm)
						mi.set_surface_override_material(s, sm)
					else:
						var props := _recover_glb_surface_props(active_mat)
						var base_srgb: Color = props["srgb"] as Color
						var base_u := float(props["unlit"])
						sm = _get_or_create_shared_rt_material(base_srgb, base_u, "opaque").duplicate() as ShaderMaterial
						sm.set_meta("__rt_base_albedo", base_srgb)
						sm.set_meta("__rt_unlit", base_u)
						sm.set_meta("__rt_blend", "opaque")
						sm.set_meta("__rt_inst_mat", true)
						_register_rt_shader_material(sm)
						mi.set_surface_override_material(s, sm)
					var orig_blend := str(sm.get_meta("__rt_blend")) if sm.has_meta("__rt_blend") else "opaque"
					var orig_u := float(sm.get_meta("__rt_unlit")) if sm.has_meta("__rt_unlit") else 0.0
					if orig_blend == "opaque":
						var target_var := "alpha" if tint.a < 0.99 else _resolve_shader_variant("opaque", orig_u)
						sm.shader = _get_ridgetop_spatial_shader(target_var)
					sm.set_shader_parameter("u_tint", Vector4(tint.r, tint.g, tint.b, tint.a))
					sm.set_shader_parameter("u_flash", Vector4(em_col.r, em_col.g, em_col.b, em_energy if has_em else 0.0))
					continue

				var over := mi.get_surface_override_material(s)
				var mat: BaseMaterial3D = null
				if over is BaseMaterial3D and over.has_meta("__rt_inst_mat"):
					mat = over as BaseMaterial3D
				else:
					var base_mat = mi.get_active_material(s)
					if base_mat is BaseMaterial3D:
						var src_bm := base_mat as BaseMaterial3D
						mat = src_bm.duplicate() as BaseMaterial3D
						if src_bm.has_meta("__rt_base_albedo"):
							mat.set_meta("__rt_base_albedo", src_bm.get_meta("__rt_base_albedo"))
						else:
							mat.set_meta("__rt_base_albedo", src_bm.albedo_color)
						if src_bm.has_meta("__rt_unlit"):
							mat.set_meta("__rt_unlit", src_bm.get_meta("__rt_unlit"))
					else:
						var std := StandardMaterial3D.new()
						std.roughness = 0.92
						std.set_meta("__rt_base_albedo", Color.WHITE)
						mat = std
					if mi.mesh is ArrayMesh and (((mi.mesh as ArrayMesh).surface_get_format(s) & Mesh.ARRAY_FORMAT_COLOR) != 0):
						mat.vertex_color_use_as_albedo = true
					mat.set_meta("__rt_inst_mat", true)
					mi.set_surface_override_material(s, mat)
				var base_alb: Color = mat.get_meta("__rt_base_albedo") as Color if mat.has_meta("__rt_base_albedo") else Color.WHITE
				var u_bm := float(mat.get_meta("__rt_unlit")) if mat.has_meta("__rt_unlit") else 0.0
				var mul_c := Color(base_alb.r * tint.r, base_alb.g * tint.g, base_alb.b * tint.b, base_alb.a * tint.a)
				if u_bm > 0.02 and mat.shading_mode != BaseMaterial3D.SHADING_MODE_UNSHADED and not has_em:
					var lw := 1.0 - u_bm
					mat.albedo_color = Color(mul_c.r * lw, mul_c.g * lw, mul_c.b * lw, mul_c.a)
					mat.emission_enabled = true
					mat.emission = Color(mul_c.r, mul_c.g, mul_c.b, 1.0)
					mat.emission_energy_multiplier = u_bm
				else:
					mat.albedo_color = mul_c
				if mul_c.a < 0.99:
					mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
				else:
					mat.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
				if has_em:
					mat.emission_enabled = true
					mat.emission = Color(em_col.r, em_col.g, em_col.b, 1.0)
					mat.emission_energy_multiplier = em_energy
					mat.set_meta("__rt_em_temp", true)
				elif mat.has_meta("__rt_em_temp") and u_bm <= 0.02:
					mat.emission_enabled = false
	for child in node.get_children():
		_apply_tint_recursive(child, tint, has_em, em_col, em_energy)

# ==============================================================================
# TEXTURES, PROCEDURAL GDSHADERS (BACKDROP & POST-PROCESS) & CANVAS2D LAYERS
# ==============================================================================

func load_texture(tex_name: String) -> Texture2D:
	var safe := sanitize_asset_name(tex_name)
	if safe == "":
		return null
	if texture_cache.has(safe):
		return texture_cache[safe] as Texture2D
	var path := "res://assets/textures/%s.png" % safe
	if ResourceLoader.exists(path):
		var res = load(path)
		if res is Texture2D:
			texture_cache[safe] = res
			return res as Texture2D
	if FileAccess.file_exists(path):
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() > 8:
			var img := Image.new()
			if img.load_png_from_buffer(bytes) == OK:
				var tex := ImageTexture.create_from_image(img)
				texture_cache[safe] = tex
				return tex
	return null

func has_texture(tex_name: String) -> bool:
	return load_texture(tex_name) != null

func load_font(font_name: String) -> Font:
	var safe := sanitize_asset_name(font_name)
	if safe == "":
		return ThemeDB.fallback_font
	if font_cache.has(safe):
		return font_cache[safe] as Font
	var path := "res://assets/fonts/%s.ttf" % safe
	if ResourceLoader.exists(path):
		var res = load(path)
		if res is Font:
			font_cache[safe] = res
			return res as Font
	if FileAccess.file_exists(path):
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() > 16:
			var ff := FontFile.new()
			ff.data = bytes
			font_cache[safe] = ff
			return ff
	return ThemeDB.fallback_font

func _normalize_gdshader_code(raw_code: String) -> String:
	if _mat2_regex == null:
		_mat2_regex = RegEx.new()
		_mat2_regex.compile("\\bmat2\\s*\\(\\s*([^,()]+)\\s*,\\s*([^,()]+)\\s*,\\s*([^,()]+)\\s*,\\s*([^,()]+)\\s*\\)")
	return _mat2_regex.sub(raw_code, "mat2(vec2($1, $2), vec2($3, $4))", true)

func load_shader(shader_name: String) -> Shader:
	var safe := sanitize_asset_name(shader_name)
	if safe == "":
		return null
	if shader_cache.has(safe):
		return shader_cache[safe] as Shader
	var path := "res://assets/shaders/%s.gdshader" % safe
	var sh: Shader = null
	if FileAccess.file_exists(path):
		var code := FileAccess.get_file_as_string(path)
		if code != "":
			sh = Shader.new()
			sh.code = _normalize_gdshader_code(code)
	elif ResourceLoader.exists(path):
		var loaded = load(path)
		if loaded is Shader:
			sh = loaded as Shader
	if sh != null:
		shader_cache[safe] = sh
		var utypes: Dictionary = {}
		for u_entry in sh.get_shader_uniform_list():
			if u_entry is Dictionary:
				var ud: Dictionary = u_entry as Dictionary
				utypes[str(ud.get("name", ""))] = int(ud.get("type", TYPE_NIL))
		_shader_uniform_types[safe] = utypes
	return sh

func _apply_shader_uniform(mat: ShaderMaterial, shader_key: String, uname: String, val: Variant) -> void:
	if mat == null or not _shader_uniform_types.has(shader_key):
		return
	var utypes: Dictionary = _shader_uniform_types[shader_key] as Dictionary
	if not utypes.has(uname):
		return
	var utype := int(utypes[uname])
	if utype == TYPE_FLOAT:
		mat.set_shader_parameter(uname, float(val))
	elif utype == TYPE_INT:
		mat.set_shader_parameter(uname, int(val))
	elif utype == TYPE_VECTOR2:
		if val is Vector2:
			mat.set_shader_parameter(uname, val as Vector2)
		elif val is Array and (val as Array).size() >= 2:
			var a2 := val as Array
			mat.set_shader_parameter(uname, Vector2(float(a2[0]), float(a2[1])))
	elif utype == TYPE_VECTOR3:
		mat.set_shader_parameter(uname, _to_vec3(val, Vector3.ZERO))
	elif utype == TYPE_VECTOR4:
		if val is Vector4:
			mat.set_shader_parameter(uname, val as Vector4)
		else:
			var c4 := _to_color(val, Color.WHITE)
			mat.set_shader_parameter(uname, Vector4(c4.r, c4.g, c4.b, c4.a))
	elif utype == TYPE_COLOR:
		mat.set_shader_parameter(uname, _to_color(val, Color.WHITE))
	else:
		mat.set_shader_parameter(uname, val)

func _ensure_backdrop_pipeline() -> void:
	if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
		return
	_backdrop_viewport = SubViewport.new()
	_backdrop_viewport.name = "RidgetopBackdropViewport"
	_backdrop_viewport.disable_3d = true
	_backdrop_viewport.transparent_bg = false
	_backdrop_viewport.size = _compute_half_viewport_size()
	_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE
	add_child(_backdrop_viewport)

	_backdrop_mat = ShaderMaterial.new()
	_backdrop_rect = ColorRect.new()
	_backdrop_rect.name = "BackdropQuad"
	_backdrop_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_backdrop_rect.material = _backdrop_mat
	_backdrop_viewport.add_child(_backdrop_rect)
	_backdrop_rect.position = Vector2.ZERO
	_backdrop_rect.size = Vector2(_backdrop_viewport.size)

	var is_gl_compat := RenderingServer.get_current_rendering_method() == "gl_compatibility"
	var sky_shader := Shader.new()
	sky_shader.code = "shader_type sky;\nuniform sampler2D bg_tex : filter_linear, repeat_disable;\nuniform mat4 u_sky_cam;\nuniform float u_srgb_direct = 1.0;\nvec3 rt_srgb_to_linear(vec3 c) {\n  vec3 cs = clamp(c, 0.0, 1.0);\n  return mix(cs / 12.92, pow((cs + vec3(0.055)) / 1.055, vec3(2.4)), step(vec3(0.04045), cs));\n}\nvoid sky() {\n  float vz = max(0.0001, dot(EYEDIR, u_sky_cam[2].xyz));\n  float sx = 0.5 + 0.5 * (dot(EYEDIR, u_sky_cam[0].xyz) / vz);\n  float sy = 0.5 - 0.5 * (dot(EYEDIR, u_sky_cam[1].xyz) / vz);\n  vec3 raw = texture(bg_tex, clamp(vec2(sx, sy), vec2(0.0), vec2(1.0))).rgb;\n  COLOR = u_srgb_direct > 0.5 ? raw : rt_srgb_to_linear(raw);\n}\n"
	_backdrop_sky_mat = ShaderMaterial.new()
	_backdrop_sky_mat.shader = sky_shader
	_backdrop_sky_mat.set_shader_parameter("bg_tex", _backdrop_viewport.get_texture())
	_backdrop_sky_mat.set_shader_parameter("u_srgb_direct", 1.0 if is_gl_compat else 0.0)
	_update_sky_cam_uniform()
	_backdrop_sky = Sky.new()
	_backdrop_sky.sky_material = _backdrop_sky_mat

func set_backdrop_shader(shader_name: Variant, uniforms: Dictionary = {}) -> void:
	if shader_name == null or str(shader_name).strip_edges() == "":
		_backdrop_active = false
		_backdrop_shader_name = ""
		if _backdrop_viewport != null and is_instance_valid(_backdrop_viewport):
			_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
		if world_env != null and world_env.environment != null and world_env.environment.sky == _backdrop_sky:
			var fc: Color = lighting_state["fog_color"] as Color
			world_env.environment.background_mode = Environment.BG_COLOR
			world_env.environment.background_color = Color(fc.r, fc.g, fc.b, 1.0)
		return
	var safe := sanitize_asset_name(str(shader_name))
	var sh := load_shader(safe)
	if sh == null:
		return
	_ensure_backdrop_pipeline()
	if _backdrop_mat.shader != sh:
		_backdrop_mat.shader = sh
	_backdrop_shader_name = safe
	_apply_shader_uniform(_backdrop_mat, safe, "uSunDir", lighting_state["direction"])
	for k in uniforms.keys():
		_apply_shader_uniform(_backdrop_mat, safe, str(k), uniforms[k])
	if world_env != null and world_env.environment != null:
		world_env.environment.sky = _backdrop_sky
		world_env.environment.background_mode = Environment.BG_SKY
	_backdrop_active = true
	_backdrop_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE

func _ensure_post_pipeline() -> void:
	if _post_layer != null and is_instance_valid(_post_layer):
		return
	_post_layer = CanvasLayer.new()
	_post_layer.name = "RidgetopPostLayer"
	_post_layer.layer = 0
	add_child(_post_layer)

	_post_mat = ShaderMaterial.new()
	_post_rect = ColorRect.new()
	_post_rect.name = "PostProcessQuad"
	_post_rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	_post_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_post_rect.material = _post_mat
	_post_rect.visible = false
	_post_layer.add_child(_post_rect)

func set_post_shader(shader_name: Variant, uniforms: Dictionary = {}) -> void:
	if shader_name == null or str(shader_name).strip_edges() == "":
		_post_shader_name = ""
		if _post_rect != null and is_instance_valid(_post_rect):
			_post_rect.visible = false
		if _post_layer != null and is_instance_valid(_post_layer):
			_post_layer.visible = false
		return
	var safe := sanitize_asset_name(str(shader_name))
	var sh := load_shader(safe)
	if sh == null:
		if _post_rect != null and is_instance_valid(_post_rect):
			_post_rect.visible = false
		return
	_ensure_post_pipeline()
	if _post_mat.shader != sh:
		_post_mat.shader = sh
	_post_shader_name = safe
	_apply_shader_uniform(_post_mat, safe, "uSunDir", lighting_state["direction"])
	for k in uniforms.keys():
		_apply_shader_uniform(_post_mat, safe, str(k), uniforms[k])
	_post_layer.visible = true
	_post_rect.visible = true

func ensure_ui_canvas_layer() -> CanvasLayer:
	if _ui_canvas_layer != null and is_instance_valid(_ui_canvas_layer):
		return _ui_canvas_layer
	_ui_canvas_layer = CanvasLayer.new()
	_ui_canvas_layer.name = "RidgetopUILayer"
	_ui_canvas_layer.layer = 2
	add_child(_ui_canvas_layer)
	return _ui_canvas_layer

func create_canvas2d_layer(layer_name: String = "Canvas2DLayer", z_idx: Variant = 0) -> Control:
	var ui_layer := ensure_ui_canvas_layer()
	var ctrl: Control = null
	if ResourceLoader.exists("res://scripts/ridgetop_canvas2d.gd"):
		var script_res = load("res://scripts/ridgetop_canvas2d.gd")
		if script_res is Script:
			var inst = (script_res as Script).new()
			if inst is Control:
				ctrl = inst as Control
	if ctrl == null:
		ctrl = Control.new()
	ctrl.name = sanitize_asset_name(layer_name) if layer_name != "" else "Canvas2DLayer"
	ctrl.set_anchors_preset(Control.PRESET_FULL_RECT)
	ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	ctrl.z_index = int(z_idx)
	ui_layer.add_child(ctrl)
	_canvas2d_layers.append(ctrl)
	if ctrl.has_method("setup"):
		ctrl.setup(self)
	return ctrl

func world_to_screen(pos_val: Variant) -> Variant:
	if camera == null:
		return null
	var wp := _to_vec3(pos_val, Vector3.ZERO)
	if camera.is_position_behind(wp):
		return null
	var sp := camera.unproject_position(wp)
	return [sp.x, sp.y]

func project_ray(screen_pos_val: Variant) -> Variant:
	if camera == null:
		return null
	var sx := 0.0
	var sy := 0.0
	if screen_pos_val is Vector2:
		sx = (screen_pos_val as Vector2).x
		sy = (screen_pos_val as Vector2).y
	elif screen_pos_val is Array and (screen_pos_val as Array).size() >= 2:
		var a := screen_pos_val as Array
		sx = float(a[0])
		sy = float(a[1])
	var sp := Vector2(sx, sy)
	var orig := camera.project_ray_origin(sp)
	var dir := camera.project_ray_normal(sp)
	return {
		"origin": [orig.x, orig.y, orig.z],
		"direction": [dir.x, dir.y, dir.z]
	}

func raycast_plane(screen_pos_val: Variant, plane_y_val: Variant = 0.0) -> Variant:
	if camera == null:
		return null
	var plane_y := float(plane_y_val)
	var sx := 0.0
	var sy := 0.0
	if screen_pos_val is Vector2:
		sx = (screen_pos_val as Vector2).x
		sy = (screen_pos_val as Vector2).y
	elif screen_pos_val is Array and (screen_pos_val as Array).size() >= 2:
		var a := screen_pos_val as Array
		sx = float(a[0])
		sy = float(a[1])
	var sp := Vector2(sx, sy)
	var orig := camera.project_ray_origin(sp)
	var dir := camera.project_ray_normal(sp)
	if absf(dir.y) < 0.0001:
		return null
	var t := (plane_y - orig.y) / dir.y
	if t < 0.0:
		return null
	var hit := orig + dir * t
	return [hit.x, hit.y, hit.z]

func load_compiled_module(mod_path: String) -> Object:
	var res_path := mod_path if mod_path.begins_with("res://") else ("res://scripts/compiled/" + mod_path.trim_prefix("/"))
	if not ResourceLoader.exists(res_path):
		return null
	if rt_script != null:
		return rt_script.mod(res_path)
	var script = load(res_path)
	if script is GDScript:
		var inst = (script as GDScript).new()
		if inst != null and inst.has_method("__init_module"):
			inst.__init_module()
		return inst
	return null

func list_compiled_modules() -> Array[String]:
	var out: Array[String] = []
	_scan_compiled_dir("res://scripts/compiled", out)
	return out

func _scan_compiled_dir(dir_path: String, out: Array[String]) -> void:
	var dir := DirAccess.open(dir_path)
	if dir == null:
		return
	dir.list_dir_begin()
	var entry := dir.get_next()
	while entry != "":
		if not entry.begins_with("."):
			var full := dir_path + "/" + entry
			if dir.current_is_dir():
				_scan_compiled_dir(full, out)
			elif entry.ends_with(".gd") and full != "res://scripts/compiled/rt.gd":
				out.append(full)
		entry = dir.get_next()
	dir.list_dir_end()
