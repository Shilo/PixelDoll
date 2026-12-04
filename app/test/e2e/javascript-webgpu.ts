// Executed in the browser page, using only the exported module and its PNGs.
export async function compareWebGpuLayers({
	moduleUrl,
	manifestUrl
}: {
	moduleUrl: string;
	manifestUrl: string;
}) {
	const adapter = await navigator.gpu?.requestAdapter();
	if (!adapter) return null;
	// TypeScript's DOM library describes the interfaces without these flag objects.
	const { GPUTextureUsage, GPUBufferUsage, GPUMapMode } = globalThis as typeof globalThis & {
		GPUTextureUsage: Record<
			'RENDER_ATTACHMENT' | 'COPY_SRC' | 'TEXTURE_BINDING' | 'COPY_DST',
			number
		>;
		GPUBufferUsage: Record<'UNIFORM' | 'COPY_DST' | 'MAP_READ', number>;
		GPUMapMode: { READ: number };
	};
	const { loadPaperdoll, Paperdoll, decodePngBytes, applyPalette } = await import(moduleUrl);
	const asset = await loadPaperdoll(manifestUrl);
	const doll = new Paperdoll(asset, 'current');
	const direction = 'west';
	doll.play('walk', direction);
	doll.update(100);
	const frame = doll.frame();
	const baked = await decodePngBytes(
		new Uint8Array(
			await (await fetch(new URL('sprites/outfits/current/walk.png', manifestUrl))).arrayBuffer()
		)
	);
	// The manifest's reader rule: a mirrored view the sheets do not store is its source's row, flipped.
	const { rig, export: info } = asset.manifest;
	const rows: string[] = info.rows ?? rig.directions.map((dir: { id: string }) => dir.id);
	const flip = !rows.includes(direction);
	const row = rows.indexOf(
		flip ? rig.directions.find((dir: { id: string }) => dir.id === direction).mirrorOf : direction
	);
	// Exercise a readback stride larger than the requested row width.
	const width = frame.w + 3,
		height = frame.h + 1,
		stride = Math.ceil((width * 4) / 256) * 256;
	const device = await adapter.requestDevice();
	try {
		device.pushErrorScope('validation');
		const shader = device.createShaderModule({
			code: `
				struct Draw { destination: vec2f, source: vec2f, size: vec2f, screen: vec2f, flip: vec2f }
				@group(0) @binding(0) var sheet: texture_2d<f32>;
				@group(0) @binding(1) var<uniform> draw: Draw;
				@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
					let corners = array(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
					let point = (draw.destination + corners[i] * draw.size) / draw.screen;
					return vec4f(point.x * 2 - 1, 1 - point.y * 2, 0, 1);
				}
				@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
					var local = p.xy - draw.destination;
					if (draw.flip.x > 0.5) { local.x = draw.size.x - local.x; }
					let rgba = textureLoad(sheet, vec2i(local + draw.source), 0);
					return vec4f(rgba.rgb * rgba.a, rgba.a);
				}
			`
		});
		const sourceOver = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
		const pipeline = device.createRenderPipeline({
			layout: 'auto',
			vertex: { module: shader },
			fragment: {
				module: shader,
				targets: [{ format: 'rgba8unorm', blend: { color: sourceOver, alpha: sourceOver } }]
			}
		});
		const target = device.createTexture({
			size: [width, height],
			format: 'rgba8unorm',
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
		});
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginRenderPass({
			colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }]
		});
		pass.setPipeline(pipeline);
		const drawSheet = (
			sheet: {
				w: number;
				h: number;
				data: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
			},
			rectangle: number[],
			flipX = false
		) => {
			const texture = device.createTexture({
				size: [sheet.w, sheet.h],
				format: 'rgba8unorm',
				usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
			});
			device.queue.writeTexture({ texture }, sheet.data, { bytesPerRow: sheet.w * 4 }, [
				sheet.w,
				sheet.h
			]);
			const buffer = device.createBuffer({
				size: 48,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
			});
			device.queue.writeBuffer(
				buffer,
				0,
				new Float32Array([...rectangle, width, height, flipX ? 1 : 0, 0])
			);
			pass.setBindGroup(
				0,
				device.createBindGroup({
					layout: pipeline.getBindGroupLayout(0),
					entries: [
						{ binding: 0, resource: texture.createView() },
						{ binding: 1, resource: { buffer } }
					]
				})
			);
			pass.draw(6);
		};
		for (const draw of doll.layers()) {
			const source = asset.sheets.get(draw.sheet);
			const sheet = draw.colors.size ? applyPalette(source, draw.colors) : source;
			drawSheet(
				sheet,
				[frame.x + draw.x, frame.y + draw.y, draw.sx, draw.sy, draw.w, draw.h],
				draw.flipX
			);
		}
		// Two translucent layers at a spare pixel catch an incorrect alpha blend factor.
		for (const data of [new Uint8Array([100, 0, 0, 128]), new Uint8Array([0, 50, 0, 128])])
			drawSheet({ w: 1, h: 1, data }, [frame.w, frame.h, 0, 0, 1, 1]);
		pass.end();
		const readback = device.createBuffer({
			size: stride * height,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
		});
		encoder.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow: stride }, [
			width,
			height
		]);
		device.queue.submit([encoder.finish()]);
		const error = await device.popErrorScope();
		if (error) throw new Error(error.message);
		await readback.mapAsync(GPUMapMode.READ);
		const actual = new Uint8Array(readback.getMappedRange());
		let mismatchedChannels = 0;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const column = flip && x < frame.w ? frame.w - 1 - x : x;
				const start = ((row * frame.h + y) * baked.w + doll.cell * frame.w + column) * 4;
				const alpha = x < frame.w && y < frame.h ? baked.data[start + 3] : 0;
				for (let channel = 0; channel < 4; channel++) {
					const expected =
						x === frame.w && y === frame.h
							? [25, 25, 0, 192][channel]
							: !alpha || channel === 3
								? alpha
								: Math.round((baked.data[start + channel] * alpha) / 255);
					mismatchedChannels += Number(actual[y * stride + x * 4 + channel] !== expected);
				}
			}
		}
		readback.unmap();
		return mismatchedChannels;
	} finally {
		device.destroy();
	}
}
