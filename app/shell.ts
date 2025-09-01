import { execSync, exec } from 'node:child_process';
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

const resolveArgs = (...args: string[]) => {
	let result = '';

	const input = args.join(' ');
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
				const isExecutable = getInternalExecutable(answer);

				if (isExecutable) {
					try {
						const stdout = execSync(answer, { encoding: 'utf-8' });
						stdout && console.log(stdout.trim());
					} catch (error) {}
				} else {
					console.log(`${answer}: command not found`);
				}
			} else {
				executor.call(this, resolveArgs(...args));
			}

			this.start();
		});
	}

	get #commands() {
		return Reflect.getMetadata(COMMAND_META_KEY, this) as Record<
			string,
			(input: string) => any
		>;
	}

	@Command
	private echo(input: string) {
		const [content, stdout] = input.split(/1?>|>/);
		if (stdout) {
			fs.writeFileSync(stdout.trim(), content);
		} else {
			console.log(input);
		}
	}

	@Command
	private type(input: string) {
		const isBuiltin = Object.keys(this.#commands).includes(input);
		const isExecutable = getInternalExecutable(input);

		if (isBuiltin) {
			console.log(`${input} is a shell builtin`);
		} else if (isExecutable) {
			console.log(`${input} is ${isExecutable}/${input}`);
		} else {
			console.log(`${input}: not found`);
		}
	}

	@Command
	private exit() {
		this.#rl.close();

		process.exit(0);
	}

	@Command
	private pwd() {
		console.log(this.#cwd);
	}

	@Command
	private cd(input: string) {
		if (input === '~') {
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

		console.log(`cd: ${input}: No such file or directory`);
	}
}
