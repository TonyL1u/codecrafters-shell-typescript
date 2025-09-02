import { exec } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createInterface } from 'node:readline';

import 'reflect-metadata';

const COMMAND_META_KEY = 'custom:shell_commands';

const ESCAPE_CHARACTER_MAP: Record<string, string> = {
	n: 'n',
	// t: '\t',
	// r: '\r',
	'\\': '\\',
	"'": "'",
	'"': '"',
	' ': ' '
	// b: '\b',
	// f: '\f'
};

const Command: MethodDecorator = (target, propertyKey, descriptor) => {
	const commands = Reflect.getMetadata(COMMAND_META_KEY, target) || {};
	commands[propertyKey] = descriptor.value;
	Reflect.defineMetadata(COMMAND_META_KEY, commands, target);
};

const Redirect = (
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
				console.log(output);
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

const getInternalExecutable = (input: string) => {
	const firstChar = input[0];
	let name = input;
	// handle quoted command name
	if (firstChar === '"' || firstChar === "'") {
		const [, matched] =
			input.match(
				new RegExp(`${firstChar}([^${firstChar}]*)${firstChar}\\s*`)
			) || [];
		name = matched;
	} else {
		[name] = input.split(' ');
	}

	return (process.env.PATH?.split(':') || []).find((dir) => {
		const bin = path.resolve(dir, name);
		let canExecute = true;
		try {
			fs.accessSync(bin, fs.constants.X_OK);
		} catch (error) {
			canExecute = false;
		}

		return canExecute && fs.existsSync(bin);
	});
};

const findLongestCommonPrefix = (strArr: string[]) => {
	let result = '';
	// start loop from the shortest string
	const length = Math.min(...strArr.map((str) => str.length));
	for (let i = 0; i < length; i++) {
		const charSet = new Set(strArr.map((str) => str[i]));
		if (charSet.size === 1) {
			result += [...charSet][0];
		} else {
			break;
		}
	}

	return result;
};

const resolveArgs = (input: string) => {
	let result = '';
	let insideSingleQuote = false;
	let insideDoubleQuote = false;
	let escapeNext = false;
	for (let i = 0; i < input.length; i++) {
		const char = input[i];
		const escapeChar = ESCAPE_CHARACTER_MAP[char];

		if (escapeNext) {
			if (!escapeChar || insideSingleQuote) {
				result += char;
			} else {
				result = `${result.slice(0, -1)}${escapeChar}`;
			}
			escapeNext = false;
		} else if (char === '"' && !insideDoubleQuote && !insideSingleQuote) {
			insideDoubleQuote = true;
		} else if (char === '"' && insideDoubleQuote) {
			insideDoubleQuote = false;
		} else if (char === "'" && !insideSingleQuote && !insideDoubleQuote) {
			insideSingleQuote = true;
		} else if (char === "'" && insideSingleQuote) {
			insideSingleQuote = false;
		} else if (char === '\\' && !escapeNext) {
			result += char;
			escapeNext = true;
		} else if (
			insideDoubleQuote ||
			insideSingleQuote ||
			char !== ' ' ||
			result.at(-1) !== ' '
		) {
			result += char;
		}
	}

	return result;
};

const resolveRedirectSymbol = (input: string) => {
	let result = '';
	const regex = /(2>>|1>>|>>|2>|1>|>)[ \t]*([^\s]+)/g;
	const redirectTunnels = {
		stdout: [],
		stderr: []
	} as Record<'stdout' | 'stderr', { source: string; write?: boolean }[]>;

	let match;
	let lastSegmentEndIndex = 0;
	while ((match = regex.exec(input)) !== null) {
		const { index } = match;
		const [part, key, source] = match;
		if (key === '2>') {
			redirectTunnels.stderr.push({ source, write: true });
		}
		if (key === '2>>') {
			redirectTunnels.stderr.push({ source });
		}
		if (key === '>' || key === '1>') {
			redirectTunnels.stdout.push({ source, write: true });
		}
		if (key === '>>' || key === '1>>') {
			redirectTunnels.stdout.push({ source });
		}

		result += input.slice(lastSegmentEndIndex, index - 1);
		lastSegmentEndIndex = part.length + index;
	}

	return { result, redirectTunnels };
};

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout,
		completer: (line: string) => {
			if (!line) return [];
			this.#tabPressedCount++;

			const executables = (process.env.PATH?.split(':') || [])
				.map((dir) => {
					if (fs.existsSync(dir)) return fs.readdirSync(dir);

					return [];
				})
				.flat();
			const hits = [
				...new Set([...executables, ...Object.keys(this.#commands)])
			].filter((cmd) => cmd.startsWith(line));

			if (hits.length > 1) {
				const nextCompletion = findLongestCommonPrefix(hits);
				if (line === nextCompletion) {
					if (this.#tabPressedCount === 1) {
						process.stdout.write('\x07');
						return [[], line] as const;
					}

					if (this.#tabPressedCount === 2) {
						this.#tabPressedCount = 0;
						console.log('\n' + hits.sort().join('  '));
						process.stdout.write(`$ ${line}`);
						return [[], line] as const;
					}
				}

				this.#tabPressedCount = 0;
				return [[nextCompletion], line] as const;
			} else {
				this.#tabPressedCount = 0;

				if (hits.length === 0) {
					process.stdout.write('\x07');
					return [[], line] as const;
				}

				if (hits.length === 1) return [[`${hits[0]} `], line] as const;
			}
		}
	});
	#cwd = process.env.PWD!;
	#tabPressedCount = 0;

	start() {
		this.#rl.question('$ ', (answer) => {
			if (answer === '') {
				this.start();

				return;
			}

			const [command, ...args] = answer.split(' ');
			const executor = this.#commands[command];
			if (!executor) {
				if (getInternalExecutable(answer)) {
					exec(answer, { encoding: 'utf-8' }, (_, stdout, stderr) => {
						stdout && console.log(stdout.trim());
						stderr && console.log(stderr.trim());
						this.start();
					});
				} else {
					console.log(`${answer}: command not found`);
					this.start();
				}
			} else {
				const input = args.join(' ');
				executor.call(this, resolveArgs(input));
				this.start();
			}
		});
	}

	get #commands() {
		return Reflect.getMetadata(COMMAND_META_KEY, this) as Record<
			string,
			(input: string) => any
		>;
	}

	@Command
	@Redirect
	private echo(input?: string) {
		return input;
	}

	@Command
	@Redirect
	private type(input?: string) {
		if (!input) return;

		const isBuiltin = Object.keys(this.#commands).includes(input);
		const isExecutable = getInternalExecutable(input);

		if (isBuiltin) {
			return `${input} is a shell builtin`;
		} else if (isExecutable) {
			return `${input} is ${isExecutable}/${input}`;
		} else {
			return `${input}: not found`;
		}
	}

	@Command
	private exit() {
		this.#rl.close();

		process.exit(0);
	}

	@Command
	@Redirect
	private pwd() {
		return this.#cwd;
	}

	@Command
	@Redirect
	private cd(input?: string) {
		if (input === '~' || !input) {
			this.#cwd = os.homedir();

			return;
		} else if (path.isAbsolute(input)) {
			if (fs.existsSync(input)) {
				this.#cwd = input;

				return;
			}
		} else {
			const realTarget = path.resolve(this.#cwd, input);
			if (fs.existsSync(realTarget)) {
				this.#cwd = realTarget;

				return;
			}
		}

		throw `cd: ${input}: No such file or directory`;
	}
}
