import { box, color, createArtKit, cylinder, instances, mesh, octahedron } from 'ridgetop'
import type { InstanceBatch, Mesh, Vec3 } from 'ridgetop'

// One peaked roof with its ridge running along X. Each triangle gets its own flat normal.
const roof = mesh([
  -.5, 0, -.5,  .5, 0, -.5,  -.5, 0, .5,  .5, 0, .5,  -.5, 1, 0,  .5, 1, 0
], [2, 3, 5, 2, 5, 4, 0, 4, 5, 0, 5, 1, 0, 2, 4, 1, 5, 3, 0, 1, 3, 0, 3, 2])
const drum = cylinder(10), cone = cylinder(10, 0)
const towerCourses = [[.20, .435], [.55, .400], [.85, .370], [1.16, .339], [1.46, .309], [1.82, .273]] as const
const towerDrums = Array.from({ length: towerCourses.length - 1 }, (_, i) =>
  cylinder(10, towerCourses[i + 1][1] / towerCourses[i][1]))

// Follow the shoreline clockwise on a map with +Z pointing down.
const shore = [
  [2.15, .16], [1.82, .95], [.87, 1.35], [-.30, 1.48], [-1.42, 1.15], [-2.10, .48],
  [-2.02, -.48], [-1.30, -1.22], [-.12, -1.43], [1.12, -1.24], [1.92, -.66]
]

function coast() {
  const faces = new Map<string, number[]>()
  function face(tint: string, a: Vec3, b: Vec3, c: Vec3) {
    let list = faces.get(tint)
    if (!list) {
      list = []
      faces.set(tint, list)
    }
    list.push(...a, ...b, ...c)
  }
  const top: Vec3[] = shore.map(([x, z], i) => [x, .055 + .05 * Math.sin(i * 3), z])
  const ledge: Vec3[] = shore.map(([x, z], i) => [x * (1.02 + .07 * Math.sin(i * 4)), -.19 + .09 * Math.cos(i * 2), z * 1.07])
  const foot: Vec3[] = shore.map(([x, z], i) => [x * (1.05 + .06 * Math.cos(i * 3)), -.53, z * 1.14])
  const foam: Vec3[] = foot.map(([x, y, z]) => [x * 1.055, y, z * 1.07])
  const grass = ['aac782', '9fbf7a', '97b974', 'b4ce8c']
  const stone = ['6c848e', '8a9fa0', '5b7482', '98a7a1', '789096']
  for (let i = 0; i < shore.length; i++) {
    const j = (i + 1) % shore.length
    face(grass[i % grass.length], [0, .12, 0], top[j], top[i])
    face(stone[i % 5], top[i], top[j], ledge[j])
    face(stone[(i + 1) % 5], top[i], ledge[j], ledge[i])
    face(stone[(i + 2) % 5], ledge[i], ledge[j], foot[i])
    face(stone[(i + 3) % 5], foot[i], ledge[j], foot[j])
    face('bce8dc', foot[i], foot[j], foam[j])
    face('bce8dc', foot[i], foam[j], foam[i])
  }
  return [...faces].map(([tint, triangles]) => {
    const batch = instances(mesh(triangles))
    batch.add([0, 0, 0], [1, 1, 1], 0, color(tint))
    return batch
  })
}

/** Game-scale environment assembled once. Orbiting only changes the camera. */
export function createHeadland(): readonly InstanceBatch[] {
  const byMesh = new Map<Mesh, InstanceBatch>()
  const alphaBatches: InstanceBatch[] = []
  function put(shape: Mesh, position: Vec3, scale: Vec3, tint: string, yaw = 0, unlit = 0) {
    let batch = byMesh.get(shape)
    if (!batch) {
      batch = instances(shape)
      byMesh.set(shape, batch)
    }
    batch.add(position, scale, yaw, color(tint), unlit)
  }
  function putGlass(shape: Mesh, position: Vec3, scale: Vec3, tint: string, alpha: number, unlit = 0.25) {
    const [r, g, b] = color(tint)
    const batch = instances(shape, { blend: 'alpha' })
    batch.add(position, scale, 0, [r, g, b, alpha], unlit)
    alphaBatches.push(batch)
  }
  put(drum, [0, -.62, 0], [2.94, .16, 2.12], '55aab2', .13)
  for (const [x, z, width] of [[1.24, 1.54, .40], [1.44, 1.43, .16], [-1.65, 1.34, .32], [-1.47, 1.44, .15], [2.48, -.12, .26], [-.35, -1.80, .5]]) {
    put(box, [x, -.535, z], [width, .008, .025], 'bde8de', .13, .30)
  }
  for (const [x, z, size] of [[1.97, .90, .30], [2.12, .77, .17], [-1.72, 1.06, .24], [-1.93, .94, .15], [1.56, -1.32, .22]]) {
    put(octahedron, [x, -.47, z], [size, size * .85, size * .75], '768c92', x)
  }

  const tx = .66, tz = -.28
  const cream = 'fff2d2', red = 'e66d4c', iron = '273e49', warmGlow = 'ffe296'
  // Stepped stone foundation plinth & tower doorstep.
  put(drum, [tx, .11, tz], [.54, .10, .54], '7d8583')
  put(drum, [tx, .18, tz], [.48, .11, .48], '9ea59d')
  put(box, [tx, .15, tz + .47], [.24, .06, .16], '8b928d')
  // Keep the taper continuous through the painted bands.
  for (let i = 1; i < towerCourses.length; i++) {
    const [low, base] = towerCourses[i - 1], [high] = towerCourses[i]
    put(towerDrums[i - 1], [tx, (low + high) / 2, tz], [base, high - low, base], i % 2 ? cream : red)
  }
  // Tower entry door, lintel, and warm lit stair windows.
  put(box, [tx, .33, tz + .415], [.16, .27, .055], iron)
  put(box, [tx, .475, tz + .425], [.20, .035, .065], '7d8583')
  put(box, [tx, 1.04, tz + .34], [.14, .19, .05], iron)
  put(box, [tx, 1.04, tz + .362], [.085, .125, .02], warmGlow, 0, .72)
  put(box, [tx, .935, tz + .355], [.17, .028, .055], '9ea59d')
  put(box, [tx + .30, 1.47, tz], [.05, .14, .12], iron)
  put(box, [tx + .322, 1.47, tz], [.02, .085, .075], warmGlow, 0, .72)
  // Corbeled gallery skirt, iron balcony, railing, and glass lantern chamber.
  put(drum, [tx, 1.78, tz], [.34, .07, .34], '3c5662')
  put(drum, [tx, 1.84, tz], [.43, .09, .43], iron)
  const posts = 8
  for (let i = 0; i < posts; i++) {
    const a = 2 * Math.PI * i / posts, b = 2 * Math.PI * (i + 1) / posts
    const ax = .382 * Math.cos(a), az = .382 * Math.sin(a)
    const bx = .382 * Math.cos(b), bz = .382 * Math.sin(b)
    put(box, [tx + ax, 1.98, tz + az], [.024, .20, .024], iron)
    put(box, [tx + (ax + bx) / 2, 2.075, tz + (az + bz) / 2], [.025, .025, Math.hypot(bx - ax, bz - az)], iron, Math.atan2(bx - ax, bz - az))
    put(box, [tx + .26 * Math.cos(a), 2.08, tz + .26 * Math.sin(a)], [.032, .43, .032], iron)
  }
  put(drum, [tx, 2.09, tz], [.13, .28, .13], 'fff3bd', 0, .96)
  putGlass(drum, [tx, 2.09, tz], [.24, .37, .24], 'b8f2ec', .28, .30)
  put(drum, [tx, 2.30, tz], [.33, .055, .33], iron)
  put(cone, [tx, 2.47, tz], [.38, .31, .38], red)
  put(drum, [tx, 2.63, tz], [.075, .06, .075], 'e5b057')
  put(drum, [tx, 2.71, tz], [.024, .14, .024], iron)

  // Keeper's cottage with stone plinth, porch awning, lit windows, chimney pot, and stone path.
  const hx = -.64, hz = .32
  put(box, [hx, .12, hz], [.86, .10, .65], '838a85')
  put(box, [hx, .34, hz], [.80, .42, .59], cream)
  for (const cx of [-.40, .40]) for (const cz of [-.295, .295]) {
    put(box, [hx + cx, .34, hz + cz], [.05, .43, .05], '7a5943')
  }
  put(roof, [hx, .55, hz], [.96, .34, .80], 'bc5a45')
  put(box, [hx, .88, hz], [.98, .045, .055], '8e4233')
  put(box, [hx - .23, .80, hz - .06], [.13, .32, .14], '7d7b76')
  put(box, [hx - .23, .97, hz - .06], [.17, .04, .18], '5f6466')
  put(drum, [hx - .23, 1.02, hz - .06], [.045, .08, .045], 'b9634c')
  // Cottage door, timber porch overhang, and stone step.
  put(box, [hx + .18, .28, hz + .30], [.17, .31, .028], '3c7379')
  put(box, [hx + .18, .12, hz + .36], [.23, .055, .12], '9ea59d')
  put(box, [hx + .18, .46, hz + .365], [.27, .035, .14], '8e4233')
  // Warm lit cottage windows with frames and sills.
  put(box, [hx - .19, .37, hz + .30], [.17, .15, .028], iron)
  put(box, [hx - .19, .37, hz + .314], [.115, .095, .016], warmGlow, 0, .68)
  put(box, [hx - .19, .285, hz + .312], [.20, .024, .04], '7a5943')
  put(box, [hx + .407, .37, hz], [.026, .14, .15], iron)
  put(box, [hx + .42, .37, hz], [.016, .09, .10], warmGlow, 0, .68)
  put(box, [hx + .418, .29, hz], [.04, .024, .18], '7a5943')
  for (const [x, z, yaw] of [[-.37, .83, .24], [-.15, .72, .60], [.09, .57, .60], [.36, .40, .50], [.58, .23, .10]]) {
    put(drum, [x, .117, z], [.16, .025, .095], 'dfd1b2', yaw)
  }
  // Timber landing with planks, stringers, pilings, and mooring bollards.
  for (let i = 0; i < 6; i++) put(box, [-.64, .07, 1.27 + i * .115], [.42, .06, .10], i % 2 ? 'b4895d' : 'a67b52')
  for (const sx of [-.81, -.47]) put(box, [sx, .02, 1.56], [.045, .055, .68], '7e5e47')
  for (const x of [-.82, -.46]) for (const z of [1.42, 1.85]) {
    put(box, [x, -.14, z], [.065, .70, .065], '6e5240')
  }
  for (const x of [-.82, -.46]) {
    put(drum, [x, .155, 1.85], [.045, .13, .045], '5e4637')
    put(drum, [x, .225, 1.85], [.052, .025, .052], 'd8c39b')
  }

  // Coastal grove, shrubs, and dockside supply crate using the shared art kit.
  const grove = createArtKit({ palette: { leaf: '#347566', ground: '#639b78', wood: '#8c6b4f', accent: '#df9549', ink: '#293e4a' } }).group()
  for (const [x, z, scale] of [[-1.46, -.22, .60], [-1.02, -.68, .77], [-.53, -.91, .60], [1.48, -.60, .42]]) {
    grove.add('pine', [x, .07, z], { scale, yaw: x })
  }
  grove.add('crate', [-.74, .10, 1.38], { scale: .16, yaw: .25 })
  grove.add('rock', [.08, .09, -.74], { scale: .24, yaw: .8 })
  grove.add('rock', [-1.22, .08, .66], { scale: .20, yaw: -.5 })
  return [...coast(), ...byMesh.values(), ...grove.batches, ...alphaBatches]
}
