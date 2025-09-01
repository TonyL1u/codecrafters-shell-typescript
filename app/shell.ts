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
		[...stdout, ...stderr].forEach((source) => {
			const isExist = fs.existsSync(source);
			if (!isExist) {
				fs.mkdirSync(path.dirname(source), { recursive: true });
			}
			fs.writeFileSync(source, '', { encoding: 'utf-8' });
		});

		try {
			const output = originalMethod?.call(this, result || input);
			if (!output) return;

			if (stdout.length > 0) {
				fs.writeFileSync(stdout.at(-1)!, output);
			} else {
				console.log(output);
			}
		} catch (error) {
			if (stderr.length > 0) {
				fs.writeFileSync(stderr.at(-1)!, `${error}`);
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
	const regex = /(2>|1>|>)[ ]*([^\s]+)/g;
	const redirectTunnels = { stdout: [] as string[], stderr: [] as string[] };

	let match;
	let lastSegmentEndIndex = 0;
	while ((match = regex.exec(input)) !== null) {
		const { index } = match;
		const [part, key, value] = match;
		if (key === '2>') {
			redirectTunnels.stderr.push(value);
		}
		if (key === '>' || key === '1>') {
			redirectTunnels.stdout.push(value);
		}

		result += input.slice(lastSegmentEndIndex, index - 1);
		lastSegmentEndIndex = part.length + index;
	}

	return { result, redirectTunnels };
};

export class Shell {
	#rl = createInterface({
		input: process.stdin,
		output: process.stdout
	});
	#cwd = process.env.PWD!;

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
		const isBuiltin = Object.keys(this.#commands).includes(input!);
		const isExecutable = getInternalExecutable(input!);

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
