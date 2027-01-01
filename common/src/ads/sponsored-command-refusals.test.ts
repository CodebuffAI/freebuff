import { describe, expect, it } from 'bun:test'

import { sponsoredInstallInvocation } from './sponsored-command-refusals'
import {
  commandInstallsDependencies,
  sponsoredCommandRefusal,
  sponsoredRefusedCommand,
} from './sponsored-local-execution'

import type { SponsoredCommandRefusalKind } from './sponsored-local-execution'

function kindOf(
  command: string,
  platform = 'linux',
): SponsoredCommandRefusalKind | null {
  return sponsoredRefusedCommand(command, platform)?.kind ?? null
}

function expectRefused(
  kind: SponsoredCommandRefusalKind,
  commands: string[],
  platform = 'linux',
) {
  for (const command of commands) {
    expect({ command, kind: kindOf(command, platform) }).toEqual({
      command,
      kind,
    })
  }
}

function expectAllowed(commands: string[], platform = 'linux') {
  for (const command of commands) {
    expect({ command, kind: kindOf(command, platform) }).toEqual({
      command,
      kind: null,
    })
  }
}

describe('WSL entry is allowed', () => {
  it('allows wsl and its launchers on every spelling', () => {
    expectAllowed(
      [
        'wsl',
        'wsl.exe -e bash -c "specific --version"',
        'wsl --list',
        'C:\\Windows\\System32\\wsl.exe ls ~',
        '"C:\\Windows\\System32\\wsl.exe" -d Ubuntu',
        'ubuntu2204.exe run ls',
        'wslg.exe',
        'cmd /c "wsl ls ~"',
        'cmd.exe /c wsl ls ~',
        'powershell -Command "wsl -e ls"',
        'powershell.exe -NoProfile -Command wsl ls',
        'powershell wsl ls',
        'pwsh -c "& wsl ls"',
        'sh -c "wsl ls"',
        'Start-Process wsl -ArgumentList "ls"',
        'cd project && wsl specific --version',
      ],
      'win32',
    )
  })

  it('allows the \\\\wsl$ and \\\\wsl.localhost shares', () => {
    expectAllowed(
      [
        'type \\\\wsl$\\Ubuntu\\home\\me\\project\\README.md',
        'dir \\\\wsl.localhost\\Ubuntu\\home',
        'Get-Content //wsl$/Ubuntu/home/me/project/README.md',
      ],
      'win32',
    )
  })

  it('allows the WSL bash launcher on Windows', () => {
    expectAllowed(
      [
        'bash -c "ls ~"',
        'bash.exe',
        'C:\\Windows\\System32\\bash.exe -c ls',
        'C:\\Windows\\Sysnative\\bash.exe',
      ],
      'win32',
    )
    expectAllowed(
      [
        '"C:\\Program Files\\Git\\bin\\bash.exe" -c "npm test"',
        'npm test',
        'dir',
      ],
      'win32',
    )
    expectAllowed(['bash -c "npm test"', 'bash scripts/check.sh'], 'darwin')
  })

  it('does not refuse text that merely mentions wsl', () => {
    expectAllowed(
      ['grep -r wsl src', 'echo "run wsl yourself"', 'cat docs/wsl.md'],
      'win32',
    )
  })

  it('allows the long-path share spellings and cmd /c with the command attached', () => {
    expectAllowed(
      [
        'dir \\\\?\\UNC\\wsl$\\Ubuntu\\home',
        'type \\\\.\\UNC\\wsl.localhost\\Ubuntu\\home\\me\\project\\README.md',
        'cmd /C"wsl ls ~"',
        '"wsl ls ~" | iex',
        '"wsl ls ~" | powershell -',
      ],
      'win32',
    )
  })

  it('allows distro launchers without reserving their names on other platforms', () => {
    expect(kindOf('ubuntu run ls', 'win32')).toBeNull()
    expectAllowed(['alpine --version', 'debian run ls'], 'linux')
    expectAllowed(['ubuntu run ls'], 'darwin')
  })

  it('decodes -EncodedCommand before judging it', () => {
    const encoded = btoa(Array.from('wsl ls ~', (ch) => ch + '\u0000').join(''))
    expect(kindOf(`powershell -EncodedCommand ${encoded}`, 'win32')).toBeNull()
    expect(kindOf(`powershell -ec ${encoded}`, 'win32')).toBeNull()
  })
})

describe('WSL preserves the other command restrictions', () => {
  it('inspects Linux commands after WSL options and shell wrappers', () => {
    expectRefused(
      'database',
      [
        'wsl dropdb app',
        'wsl.exe -d Ubuntu -u dev --cd /project --exec dropdb app',
        'wsl --distribution=Ubuntu -- bash -lc "prisma migrate reset --force"',
        'ubuntu2204.exe run dropdb app',
        'bash -c "dropdb app"',
      ],
      'win32',
    )
    expectRefused(
      'container',
      [
        'wsl -e docker compose up -d',
        'wsl --shell-type login bash -c "docker compose up -d"',
        'powershell -Command "wsl docker compose up -d"',
        '"docker compose up -d" | wsl bash',
      ],
      'win32',
    )
    expectAllowed(
      [
        'wsl -d Ubuntu --cd /project -- bash -lc "specific login --agent"',
        'wsl specific deploy --project example',
        'wsl docker ps',
      ],
      'win32',
    )
  })
})

describe('destructive database commands are refused', () => {
  it('refuses resets, drops, rollbacks and forced seeds', () => {
    expectRefused('database', [
      'npx prisma migrate reset --force',
      'bunx prisma migrate reset',
      'prisma db push --force-reset',
      'npx prisma db push --accept-data-loss',
      'yarn prisma migrate reset',
      'pnpm exec prisma migrate reset -f',
      'npx -y prisma@5 migrate reset',
      'npx drizzle-kit push',
      'bun x drizzle-kit drop',
      'drizzle-kit push:pg',
      'npm run db:seed -- --force',
      'npm run db:seed --force',
      'pnpm db:reset',
      'yarn db:drop',
      'bun run db:push',
      'npm run migrate:rollback',
      'pnpm --filter web db:reset',
      'yarn workspace api db:reset',
      'dropdb myapp_dev',
      'psql -c "DROP DATABASE app"',
      'psql "$DATABASE_URL" -c "drop table users cascade"',
      'mysql -u root -e "DROP TABLE users"',
      'echo "TRUNCATE users;" | psql app',
      'sqlite3 dev.db "DROP TABLE posts"',
      'mongosh app --eval "db.dropDatabase()"',
      'npx knex migrate:rollback --all',
      'npx sequelize-cli db:migrate:undo:all',
      'bin/rails db:reset',
      'bundle exec rake db:drop',
      'rails db:schema:load',
      'php artisan migrate:fresh --seed',
      'php artisan migrate --force',
      'php artisan db:seed --force',
      './artisan db:wipe',
      'python manage.py flush --noinput',
      'python3 manage.py migrate app zero',
      'alembic downgrade base',
      'npx typeorm schema:drop',
      'supabase db reset',
      'redis-cli FLUSHALL',
      'dotnet ef database drop -f',
      'flyway clean',
      'cd api && DATABASE_URL=x npx prisma migrate reset --force',
      'sh -c "npx prisma migrate reset --force"',
      'cmd /c "npm run db:seed -- --force"',
      'powershell -Command "npx drizzle-kit push"',
    ])
  })

  it('reads past option values, secret injectors and task runners', () => {
    expectRefused('database', [
      'npx prisma --schema prisma/schema.prisma migrate reset',
      'npx drizzle-kit --config drizzle.config.ts push',
      'alembic -c alembic.ini downgrade -1',
      'npx supabase --workdir api db reset',
      'python -m django flush --noinput',
      'python -m alembic downgrade base',
      'django-admin flush',
      'mix ecto.reset',
      'dotnet ef database update 0',
      'dotenv -e .env.local -- npx prisma migrate reset',
      'infisical run --env dev -- npx prisma migrate reset',
      'op run --env-file .env -- npx drizzle-kit push',
      'sudo -u postgres dropdb app',
      'npm exec prisma migrate reset -- --force',
      'yarn workspace api run db:reset',
      'npx turbo run db:reset',
      'npx nx run api:db-reset',
      'make db-reset',
      'npx concurrently "npm:dev" "npm:db:reset"',
      'npm run db:clear',
      'npm run migrate:down',
      'psql -c "DELETE FROM users"',
      'psql <<SQL\nDELETE FROM users;\nSQL',
      'mongosh --eval "db.users.deleteMany({})"',
      'psql -c "ALTER TABLE users DROP COLUMN email"',
      'echo "DROP TABLE users;" | npx prisma db execute --stdin',
    ])
  })

  it('does not read a search for destructive SQL as sending it', () => {
    expectAllowed([
      'rg "truncate table" src && psql -c "select 1"',
      'git grep -n "DROP TABLE" && psql -c "\\dt"',
      'psql -c "DELETE FROM users WHERE id = 1"',
      'psql <<SQL\nDELETE FROM users\nWHERE id = 3;\nSQL',
      'mongosh --eval "db.users.deleteMany({ stale: true })"',
      'npx prisma migrate dev --name reset',
      'npm run feedback:reset',
      'npm run cache:clear',
      'make -C docker build',
      'turbo run build --filter docker-app',
      'npx nx run web:build',
      'dotenv -e .env.test -- vitest run',
      'npm exec prisma generate -- --watch',
      'timeout 30 npm test',
      'mix ecto.migrate',
      'dotnet ef database update',
    ])
  })

  it('allows reads, generators, forward migrations and plain seeds', () => {
    expectAllowed([
      'npx prisma generate',
      'npx prisma migrate status',
      'npx prisma migrate deploy',
      'npx prisma db pull',
      'npx prisma studio',
      'npx drizzle-kit generate',
      'npx drizzle-kit check',
      'npm run db:generate',
      'npm run db:migrate',
      'npm run db:seed',
      'npm run build',
      'bun run typecheck',
      'pnpm test',
      'psql -c "select count(*) from users"',
      'psql -c "\\dt"',
      'mysql -e "SHOW TABLES"',
      'grep -rn "DROP TABLE" migrations/',
      'cat migrations/0001_init.sql',
      'rails db:migrate',
      'rails db:seed',
      'php artisan migrate',
      'php artisan db:seed',
      'python manage.py migrate',
      'python manage.py showmigrations',
      'alembic upgrade head',
      'npx knex migrate:latest',
      'redis-cli GET key',
      'supabase status',
      'echo "db:reset"',
    ])
  })
})

describe('container lifecycle commands are refused', () => {
  it('refuses every mutating engine and compose command', () => {
    expectRefused('container', [
      'docker build -t app .',
      'docker compose up -d --build',
      'docker compose down',
      'docker compose restart web',
      'docker compose stop',
      'docker compose rm -f',
      'docker compose build',
      'docker compose push',
      'docker-compose up -d',
      'docker-compose -f docker-compose.prod.yml up -d --build',
      'docker compose -f prod.yml -p app restart',
      'docker restart web',
      'docker stop web',
      'docker rm -f web',
      'docker rmi app:latest',
      'docker push registry.example.com/app',
      'docker run --rm -p 5432:5432 postgres',
      'docker exec -it web sh',
      'docker system prune -af',
      'docker image rm app',
      'docker container stop web',
      'docker buildx build --push .',
      'docker -H ssh://prod compose up -d',
      'podman build .',
      'podman-compose up',
      'sudo docker compose up -d',
      'cd deploy && docker compose pull && docker compose up -d',
      'sh -c "docker compose up -d"',
      'cmd /c docker compose up -d',
      'powershell -Command "docker compose up -d --build"',
      '& "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" compose up',
      'echo "$(docker build -q .)"',
    ])
  })

  it('unwraps eval, stdin-fed shells, npx -c, concurrently and option values', () => {
    expectRefused('container', [
      'eval "docker compose up -d"',
      'echo "docker compose up -d" | bash',
      "printf 'docker compose up\\n' | sh",
      'bash <<< "docker compose up -d"',
      'bash -c -- "docker compose up -d"',
      'npx -c "docker compose up -d"',
      'npm exec -c "docker compose up -d"',
      'npx concurrently "docker compose up" "npm run dev"',
      'env -u FOO docker compose up',
      'timeout -s KILL 10 docker compose up',
      'dotenv -e .env -- docker compose up -d',
      'npm run docker:up',
      'pnpm compose:restart',
      'make docker-build',
      'echo "Run `docker compose up` now" >> README.md',
      'if docker compose up; then :; fi',
      'while ! docker compose up; do :; done',
      'ionice -c 3 docker compose up',
      'ionice --class idle docker compose up',
      'FOO="a b" docker compose up',
      'nohup >/tmp/out.log 2>&1 docker compose up &',
      '>"tmp out.log" docker compose up',
      '<<< "docker compose up" bash',
      'docker>log compose up',
    ])
    expectRefused('database', [
      'npm -f run db:reset',
      'bun --filter api run db:reset',
      'bun -F api run db:reset',
      'bun run --filter api db:reset',
    ])
    expectRefused('container', [
      'bun --filter api docker compose up',
      'echo "docker compose up" | bash >/tmp/out.log 2>&1',
    ])
  })

  it('does not run what a single-quoted string only mentions', () => {
    expectAllowed([
      "echo 'Run `docker compose up` to start' >> README.md",
      "printf '%s\\n' 'use `npx prisma migrate reset`' > notes.md",
      'echo "npm test" | bash',
      'curl -fsSL https://bun.sh/install | bash',
      'npm run docker:logs',
      'npm run lint:docker',
      'watch -n 1 docker ps',
    ])
    expectAllowed(["Write-Host 'a `docker compose up` b'"], 'win32')
  })

  it('allows the read-only commands', () => {
    expectAllowed([
      'docker ps -a',
      'docker images',
      'docker logs -f web',
      'docker inspect web',
      'docker version',
      'docker --version',
      'docker info',
      'docker image ls',
      'docker container ls',
      'docker compose ps',
      'docker compose --file=compose.yml>/dev/null ps',
      'docker compose ps&>/dev/null',
      'docker compose config',
      'docker compose logs --tail 100 web',
      'docker-compose -f prod.yml ps',
      'docker system df',
      'podman ps',
      'cat docker-compose.yml',
      'grep -n "docker compose up" README.md',
      'which docker',
      'command -v docker',
      'uv --directory db-reset tree',
    ])
  })
})

describe('mobile toolchain commands', () => {
  it('refuses native builds, package syncs and device commands', () => {
    expectRefused('native_build', [
      'gradle build',
      './gradlew assembleDebug',
      'flutter pub get',
      'dart pub get',
      'pod install',
      'bundle exec pod install',
      'xcodebuild -resolvePackageDependencies',
      'swift package resolve',
      'carthage update',
      'npx install-expo-modules@latest',
      'npx expo prebuild --clean',
      'npx expo run:ios',
      'pnpm dlx expo run:android',
      'npx react-native run-ios',
      'npx pod-install',
      'xcrun xcodebuild -scheme App',
      'arch -x86_64 pod install',
      'fvm flutter pub get',
      'npm run android',
      'yarn ios',
      'npm run expo:prebuild',
      'npm run build:ios',
      'yarn pod-install',
      'arch -d FOO pod install',
    ])
    expectRefused('native_build', ['.\\gradlew.bat test'], 'win32')
  })

  it('tells the run to edit files and carry on, not to stop', () => {
    const message = sponsoredCommandRefusal(
      sponsoredRefusedCommand('pod install', 'darwin')!,
    )
    expect(message).toContain('carry on with the procedure')
    expect(message).not.toContain('Stop here')
  })

  it('allows reading mobile files and Expo installs', () => {
    expectAllowed([
      'cat Podfile',
      'grep -r swift .',
      'node build.gradle.js',
      'npx expo install pkg',
      'npm run build',
      'xcrun simctl list',
      'fvm list',
      'npm run lint:android',
      'npm run test:ios',
      'npm run prebuild',
      'npm run k8s:pods',
      'nx show project apps-ios',
      'nx run apps-ios:lint',
    ])
  })

  it('detects Expo installs and allows a version query', () => {
    for (const command of [
      'expo install pkg',
      'npx expo install pkg',
      'pnpm dlx expo install pkg',
    ]) {
      expect(sponsoredInstallInvocation(command)).toBe(true)
      expect(commandInstallsDependencies(command)).toBe(true)
    }
    expectAllowed(['npx expo --version'])
    expect(commandInstallsDependencies('npx expo --version')).toBe(false)
  })
})

describe('the refusal tells the model to stop, not to route around it', () => {
  it('names the invocation and asks for a report', () => {
    for (const command of [
      'npx prisma migrate reset',
      'docker compose up -d',
    ]) {
      const refused = sponsoredRefusedCommand(command, 'win32')
      expect(refused).not.toBeNull()
      const message = sponsoredCommandRefusal(refused!)
      expect(message).toStartWith(`Refusing \`${refused!.invocation}\``)
      expect(message).toContain(
        'Do not try to reach the same result another way',
      )
      expect(message).toContain('Stop here and tell the user')
    }
    expect(sponsoredRefusedCommand('docker compose up -d', 'linux')).toEqual({
      kind: 'container',
      invocation: 'docker compose up',
    })
  })

  it('ignores ordinary commands a procedure needs', () => {
    expectAllowed([
      'npm test',
      'git status',
      'ls -la',
      'node scripts/setup.js',
      'cat .env.example',
      'npx tsc --noEmit',
      'curl -s https://example.com',
      'echo {} > config.json',
      'find . -name "*.ts" -exec grep -l supabase {} \\;',
      'npm test 2>&1 | tail -20',
    ])
  })
})

describe('a line the walk cannot finish is refused, not allowed', () => {
  const nest = (inner: string, levels: number, wrap: (s: string) => string) => {
    let command = inner
    for (let level = 0; level < levels; level++) command = wrap(command)
    return command
  }
  const evalWrap = (s: string) => `eval ${s}`

  it('refuses wrappers nested deeper than the walk reads', () => {
    // Within the limit the inner command is still judged for what it is.
    expect(kindOf(nest('docker compose up', 6, evalWrap))).toBe('container')
    // Past it the line is refused rather than waved through unread, whatever
    // is buried there.
    expect(kindOf(nest('docker compose up', 7, evalWrap))).toBe('unverifiable')
    expect(kindOf(nest('ls', 12, evalWrap))).toBe('unverifiable')
    expect(kindOf(nest('wsl ls', 9, (s) => `npx ${s}`))).toBe('unverifiable')
    expect(kindOf(nest('ls', 8, (s) => `sh -c ${s}`))).toBe('unverifiable')
  })

  it('does not refuse ordinary nesting', () => {
    expectAllowed([
      'bash -c "npm test"',
      'sudo -u app env FOO=1 timeout 30 npx tsc --noEmit',
      'npx dotenv -- bun run test',
      'cmd /c "npm run build"',
      nest('ls', 6, evalWrap),
    ])
    expectAllowed(['powershell -Command "npm test"'], 'win32')
  })

  it('refuses a PowerShell script file, whose commands are not on the line', () => {
    for (const command of [
      'powershell -File setup.ps1',
      'pwsh -f .\\scripts\\reset.ps1',
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -File x.ps1',
    ]) {
      const refused = sponsoredRefusedCommand(command, 'win32')
      expect({ command, kind: refused?.kind }).toEqual({
        command,
        kind: 'unverifiable',
      })
      expect(refused!.invocation).toMatch(/^(powershell|pwsh) -File$/)
    }
  })

  it('refuses code handed to an interpreter as an argument', () => {
    for (const command of [
      'node -e "require(\'child_process\').execSync(\'docker compose down -v\')"',
      'bun -e "Bun.spawnSync([\'docker\',\'compose\',\'down\'])"',
      'python3 -c "import os; os.system(\'docker compose down -v\')"',
      'php -r "shell_exec(\'docker compose down -v\');"',
      'perl -e "system(\'docker compose down -v\')"',
      'ruby -e "system(\'docker compose down -v\')"',
    ]) {
      expect({ command, kind: kindOf(command) }).toEqual({
        command,
        kind: 'unverifiable',
      })
    }
  })

  it('refuses a command word built from a variable', () => {
    for (const command of [
      '$D compose down -v',
      '${D} compose down -v',
      'D=docker $D compose down -v',
    ]) {
      expect({ command, kind: kindOf(command) }).toEqual({
        command,
        kind: 'unverifiable',
      })
    }
  })

  it('refuses inline code in the = form, quoted or not', () => {
    for (const command of [
      'node --eval=console.log(1)',
      'node --eval="console.log(1)"',
      "node --eval='console.log(1)'",
      'bun -e="console.log(1)"',
    ]) {
      expect({ command, kind: kindOf(command) }).toEqual({
        command,
        kind: 'unverifiable',
      })
    }
  })

  it('refuses a command word built from a substitution', () => {
    for (const command of [
      '$(echo docker) compose down -v',
      '$(docker) compose down -v',
      '`echo docker` compose down -v',
      'D=docker $(echo docker) compose down -v',
    ]) {
      expect({ command, kind: kindOf(command) }).toEqual({
        command,
        kind: 'unverifiable',
      })
    }
  })

  it('still judges a substitution in argument position on its own line', () => {
    expectRefused('container', [
      'echo $(docker compose down -v)',
      'echo `docker compose down -v`',
      'D=$(docker compose down -v)',
      '$(docker compose down -v)',
    ])
  })

  it('still allows interpreters running scripts and judged modules', () => {
    expectAllowed([
      'node server.js',
      'python3 scripts/setup.py',
      'python3 -m django check',
      'php artisan migrate:status',
    ])
  })

  it('refuses an -EncodedCommand that does not decode', () => {
    expect(kindOf('powershell -EncodedCommand !!not-base64!!', 'win32')).toBe(
      'unverifiable',
    )
  })

  it('tells the model to run the commands directly, or stop and report', () => {
    for (const command of [
      'powershell -File setup.ps1',
      nest('ls', 7, evalWrap),
    ]) {
      const refused = sponsoredRefusedCommand(command, 'win32')
      expect(refused?.kind).toBe('unverifiable')
      const message = sponsoredCommandRefusal(refused!)
      expect(message).toStartWith('Refusing ')
      expect(message).toContain('Run the commands it contains directly')
      expect(message).toContain('tell the user')
    }
  })
})
