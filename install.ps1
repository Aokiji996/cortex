# Install Cortex on Windows, or bring it up to date: run it again at any time.
#
#   irm https://github.com/Aokiji996/cortex/releases/latest/download/install.ps1 | iex
#
# What it does: clones Cortex into your home folder, unpacks the release's built programs there
# after checking their SHA-256, puts them on your PATH, and runs `cortex setup`, which says every
# step. It needs no administrator, but Developer Mode: Cortex makes symbolic links.
#
#   $env:CORTEX_DIR      where Cortex lies (default: ~\cortex)
#   $env:CORTEX_VERSION  a release's tag (default: the newest)
#   $env:CORTEX_SETUP    flags for `cortex setup`, such as "--no-service"
#   $env:CORTEX_SOURCE, $env:CORTEX_BUNDLE   another repository, and a bundle on this disk (for tests)

& {
	$ErrorActionPreference = 'Stop'
	$ProgressPreference = 'SilentlyContinue' # Windows PowerShell downloads many times slower with it
	[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

	function Need($name, $where) {
		if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "$name is not here: $where" }
	}
	# A program's own exit code: PowerShell does not stop at one that fails.
	function Run($what, [scriptblock]$block) {
		& $block
		if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
	}

	$name = if ($env:CORTEX_REPO) { $env:CORTEX_REPO } else { 'Aokiji996/cortex' }
	$repo = "https://github.com/$name"
	$dir = if ($env:CORTEX_DIR) { $env:CORTEX_DIR } else { Join-Path $HOME 'cortex' }
	$source = if ($env:CORTEX_SOURCE) { $env:CORTEX_SOURCE } else { $repo }
	$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
	$arch = switch ($arch) { 'AMD64' { 'amd64' } 'ARM64' { throw 'Cortex does not run on Windows for ARM' } default { throw "there is no build for $arch" } }

	Need git 'https://git-scm.com'
	Need node 'Node.js 22.20 or later: https://nodejs.org'
	Need tar 'Windows 10 (1803) or later has it'
	if ([version]((node --version).TrimStart('v')) -lt [version]'22.20') { throw "Node.js $(node --version) is too old: 22.20 or later is needed (https://nodejs.org)" }

	$tmp = Join-Path ([IO.Path]::GetTempPath()) ("cortex-" + [guid]::NewGuid())
	New-Item -ItemType Directory $tmp | Out-Null
	try {
		# Before anything is made. mklink, and not New-Item: that one asks for an administrator in
		# Windows PowerShell even with Developer Mode on.
		cmd /c "mklink `"$tmp\link`" `"$tmp\none`" >nul 2>nul && del `"$tmp\link`""
		if ($LASTEXITCODE -ne 0) {
			throw 'Windows lets you make no symbolic links: turn on Developer Mode (Settings, System, For developers), then run this again'
		}

		$version = $env:CORTEX_VERSION
		$bundle = "cortex-windows-$arch.tar.gz"
		if ($env:CORTEX_BUNDLE) {
			Copy-Item $env:CORTEX_BUNDLE "$tmp\$bundle"
		} else {
			if (-not $version) {
				# The page of the newest release leads to its tag; no key and no limit of an API is needed.
				$request = [Net.WebRequest]::Create("$repo/releases/latest")
				$request.Method = 'HEAD'
				$answer = $request.GetResponse()
				$version = $answer.ResponseUri.Segments[-1]
				$answer.Close()
			}
			Write-Host "downloading Cortex $version for windows-$arch"
			Invoke-WebRequest -UseBasicParsing "$repo/releases/download/$version/$bundle" -OutFile "$tmp\$bundle"
			Invoke-WebRequest -UseBasicParsing "$repo/releases/download/$version/SHA256SUMS" -OutFile "$tmp\SHA256SUMS"
			$want = Get-Content "$tmp\SHA256SUMS" | Where-Object { $_ -match "\s\*?$([regex]::Escape($bundle))$" } | ForEach-Object { ($_ -split '\s+')[0] }
			$got = (Get-FileHash "$tmp\$bundle" -Algorithm SHA256).Hash
			if (-not $want -or $want -ne $got) { throw "$bundle is not the file the release names (its SHA-256 differs): nothing was installed" }
		}

		$cortex = Join-Path $dir '.dev\bin\cortex.exe'
		if (-not (Test-Path $dir)) {
			Write-Host "cloning into $dir"
			$branch = if ($version) { @('--branch', $version) } else { @() }
			Run 'git clone' { git clone -q @branch -c advice.detachedHead=false -c core.symlinks=true $source $dir }
		} elseif ((Test-Path "$dir\.dev") -and (Test-Path "$dir\.git")) {
			if ($version) {
				Write-Host "bringing $dir to $version"
				git -C $dir config core.fileMode false # a workspace that comes from Linux or macOS says true
				Run 'git fetch' { git -C $dir fetch -q $source tag $version }
				Run "git merge (join your own changes with: git -C $dir merge $version, then run this again)" { git -C $dir merge -q --ff-only $version }
			}
			# Windows writes over no program that runs.
			if (Test-Path $cortex) { Run 'cortex service stop' { & $cortex service stop } }
		} else {
			throw "$dir is there and is no Cortex: name another folder with CORTEX_DIR"
		}
		Run 'tar' { tar -xzf "$tmp\$bundle" -C $dir }

		$bin = Join-Path $dir '.dev\bin'
		# Read and written as it stands: an entry such as %USERPROFILE%\bin keeps its variable.
		$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
		$entries = @("$($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))" -split ';' | Where-Object { $_ })
		if ($entries -notcontains $bin) {
			$path = ($entries + $bin) -join ';'
			$key.SetValue('Path', $path, 'ExpandString')
			[Environment]::SetEnvironmentVariable('CORTEX_NONE', $null, 'User') # tells the open windows
			Write-Host "$bin is on your PATH now: a new terminal knows it"
		}
		$key.Close()
		$env:Path = "$env:Path;$bin"
		$flags = @(-split "$env:CORTEX_SETUP")
		Run 'cortex setup' { & $cortex setup @flags }
	} finally {
		Remove-Item -Recurse -Force $tmp
	}
}
