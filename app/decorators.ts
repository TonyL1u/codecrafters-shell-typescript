import * as fs from 'node:fs';
import * as path from 'node:path';
import { Duplex } from 'node:stream';

import { resolveRedirectSymbol } from './utils';

import 'reflect-metadata';

export const COMMAND_META_KEY = 'custom:shell_commands';

export const Command: MethodDecorator = (target, propertyKey, descriptor) => {
	const commands = Reflect.getMetadata(COMMAND_META_KEY, target) || {};
	commands[propertyKey] = descriptor.value;
	Reflect.defineMetadata(COMMAND_META_KEY, commands, target);
};

export const Redirect = (
	target: Object,
	propertyKey: string,
	descriptor: TypedPropertyDescriptor<(input?: string) => any>
) => {
	const originalMethod = descriptor.value;

	descriptor.value = function (input?: string) {
		const { result, redirectTunnels } = resolveRedirectSymbol(input || '');
		const { stdout, stderr } = redirectTunnels;
		[...stdout, ...stderr].forEach(({ source, write }) => {
			const isExist = fs.existsSync(source);
			if (!isExist) {
				fs.mkdirSync(path.dirname(source), { recursive: true });
			}
			if (write) {
				fs.writeFileSync(source, '');
			} else {
				fs.appendFileSync(source, '');
			}
		});

		try {
			const output = originalMethod?.call(this, result || input);
			if (!output) return;

			if (stdout.length > 0) {
				const { source, write } = stdout.at(-1)!;
				if (write) {
					fs.writeFileSync(source, `${output}\n`);
				} else {
					fs.appendFileSync(source, `${output}\n`);
				}
			} else {
				return output;
			}
		} catch (error) {
			if (stderr.length > 0) {
				const { source, write } = stderr.at(-1)!;
				if (write) {
					fs.writeFileSync(source, `${error}\n`);
				} else {
					fs.appendFileSync(source, `${error}\n`);
				}
			} else {
				console.log(`${error}`);
			}
		}
	};
};

export const Stream = (config?: { readable?: boolean; writable?: boolean }) => {
	const { readable = true, writable = false } = config || {};
	const decorator = (
		target: Object,
		propertyKey: string,
		descriptor: TypedPropertyDescriptor<(input?: string) => any>
	) => {
		const originalMethod = descriptor.value!;

		descriptor.value = function (input) {
			return {
				call: (input?: string) => {
					const output = originalMethod.call(this, input);
					output && console.log(output);
				},
				stream: (self: any) => {
					return new Duplex({
						write(chunk, encoding, callback) {
							const output: string = originalMethod.call(
								self,
								writable ? chunk.toString() : input
							);
							if (readable) {
								this.push(output ? `${output}\n` : '');
							}

							callback();
						},
						read(size) {},
						final(callback) {
							this.push(null);
							callback();
						}
					});
				}
			};
		};
	};

	return decorator;
};
