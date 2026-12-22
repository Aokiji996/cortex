package scrub

// Tests of the line scrub: known shapes of keys and
// tokens, values given to names that say they are secret, credentials inside an address, private
// key blocks, the password words of common commands. What is no secret is kept as it is.

import (
	"strings"
	"testing"
)

// A line is kept without the keys in it: known shapes of
// keys and tokens, values given to names that say they are secret, credentials inside
// an address, private key blocks. What is no secret is kept as it is.
func TestScrub(t *testing.T) {
	secrets := []string{
		"sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
		"sk-proj-AbCdEfGhIjKlMnOpQrSt",
		"ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
		"github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz",
		"xoxb-123456789012-abcdefghijklmnop",
		"AKIAIOSFODNN7EXAMPLE",
		"AIzaSyA-abcdefghijklmnopqrstuvwxyz012345",
		"hf_AbCdEfGhIjKlMnOpQrStUvWxYz",
		"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV",
	}
	for _, s := range secrets {
		for _, line := range []string{"curl -H 'x-api-key: " + s + "' https://example.com", "echo " + s, s, "export K=" + s + " && make"} {
			if got := Line(line); strings.Contains(got, s) || !strings.Contains(got, Removed) {
				t.Fatalf("%q keeps its key: %q", line, got)
			}
		}
	}
	for line, gone := range map[string]string{
		`curl -H "Authorization: Bearer abcdef0123456789abcdef" https://api`:                                               "abcdef0123456789abcdef",
		`OPENAI_API_KEY=qwertyuiop123456 python run.py`:                                                                    "qwertyuiop123456",
		`export DB_PASSWORD='correct horse battery' ; ./migrate`:                                                           "correct horse battery",
		`mysql --password=hunter2hunter2 -u root`:                                                                          "hunter2hunter2",
		`tool --api-key hunter2hunter2 --verbose`:                                                                          "hunter2hunter2",
		`git clone https://me:s3cr3tpassw0rd@github.com/me/repo.git`:                                                       "s3cr3tpassw0rd",
		`{"token": "abcdefgh12345678", "name": "lead"}`:                                                                    "abcdefgh12345678",
		"cat <<EOF\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----\nEOF": "b3BlbnNzaC1rZXktdjEAAAAA",
		`client_secret: "abcdefgh12345678"`:                                                                                "abcdefgh12345678",
	} {
		if got := Line(line); strings.Contains(got, gone) || !strings.Contains(got, Removed) {
			t.Fatalf("%q keeps %q: %q", line, gone, got)
		}
	}
	// The names stay, so the line still says what was done.
	if got := Line(`OPENAI_API_KEY=qwertyuiop123456 python run.py`); got != `OPENAI_API_KEY=`+Removed+` python run.py` {
		t.Fatalf("the name and the rest of the line stay: %q", got)
	}
	if got := Line(`git clone https://me:s3cr3tpassw0rd@github.com/me/repo.git`); got != `git clone https://me:`+Removed+`@github.com/me/repo.git` {
		t.Fatalf("an address keeps all but its password: %q", got)
	}
	for _, plain := range []string{
		"go test ./... -run TestKeyboard", "sort --key=2 data.txt", "ls -la /home/m/projects", "git commit -m 'rename the token bucket'",
		"grep -rn password_field src/", "the key idea: one table", "rm -rf build && make all", "sed -n 1,20p secret_notes.md", "author=someone_else",
		"https://example.com/a/b?page=2", "skip-this-step now", "task: t, token: 3",
	} {
		if got := Line(plain); got != plain {
			t.Fatalf("%q is no secret and was changed to %q", plain, got)
		}
	}
}

// A password or a token given to a command where that command takes one is Removed though
// it has no known shape and no secret name: curl's user:password, mysql's -p glued to its
// value, docker's or sshpass's -p, a secret name given as a word to a config set, a token
// as the user of an address, what is echoed into a command that reads its password from
// its input. The rest of the line stays, so master still sees what is being done.
func TestScrubPasswordsWhereACommandTakesThem(t *testing.T) {
	const v = "Zx9Qw7Lm2Rt5Vb8N" // a value of no known shape
	for line, want := range map[string]string{
		"curl -u bob:" + v + " https://x":                                   "curl -u bob:[removed] https://x",
		"curl -s --user bob:" + v + " https://x":                            "curl -s --user bob:[removed] https://x",
		"curl --user=bob:" + v + " https://x":                               "curl --user=bob:[removed] https://x",
		"curl -u 'bob:" + v + " and more' https://x":                        "curl -u 'bob:[removed]' https://x",
		"mysql -ubob -p" + v + " db":                                        "mysql -ubob -p[removed] db",
		"mysqldump -u root -p'" + v + "' db > d.sql":                        "mysqldump -u root -p[removed] db > d.sql",
		"docker login -u bob -p " + v + " registry":                         "docker login -u bob -p [removed] registry",
		"podman login registry -u bob -p" + v:                               "podman login registry -u bob -p[removed]",
		"helm registry login r.io --username bob -p " + v:                   "helm registry login r.io --username bob -p [removed]",
		"sshpass -p " + v + " ssh host":                                     "sshpass -p [removed] ssh host",
		"sshpass -p" + v + " scp a host:b":                                  "sshpass -p[removed] scp a host:b",
		"aws configure set aws_secret_access_key " + v:                      "aws configure set aws_secret_access_key [removed]",
		"aws configure set aws_secret_access_key " + v + " --profile p":     "aws configure set aws_secret_access_key [removed] --profile p",
		"aws configure set --profile p aws_session_token " + v:              "aws configure set --profile p aws_session_token [removed]",
		"npm config set //registry.npmjs.org/:_authToken " + v:              "npm config set //registry.npmjs.org/:_authToken [removed]",
		"npm config set //registry.npmjs.org/:_authToken=" + v:              "npm config set //registry.npmjs.org/:_authToken=[removed]",
		"git config --global user.password " + v:                            "git config --global user.password [removed]",
		"git remote set-url origin https://" + v + "@github.com/o/r.git":    "git remote set-url origin https://[removed]@github.com/o/r.git",
		"echo " + v + " | docker login --password-stdin":                    "echo [removed] | docker login --password-stdin",
		"echo -n '" + v + "' | docker login -u bob --password-stdin r.io":   "echo -n [removed] | docker login -u bob --password-stdin r.io",
		"printf '%s' " + v + " | helm registry login r.io --password-stdin": "printf '%s' [removed] | helm registry login r.io --password-stdin",
		"echo " + v + " | gh auth login --with-token":                       "echo [removed] | gh auth login --with-token",
		`curl -H "Authorization: ` + v + `" https://x`:                      `curl -H "Authorization: [removed]" https://x`,
	} {
		if got := Line(line); got != want {
			t.Errorf("%q\n got %q\nwant %q", line, got, want)
		}
		if again := Line(want); again != want { // a store scrubbed again reads the same
			t.Errorf("%q scrubbed again is %q", want, again)
		}
	}
	// Lines with no password in them stay as they are.
	for _, plain := range []string{
		"ls -p", "ls -p /tmp", "grep -p pattern file", "mkdir -p a/b", "mkdir -p build/out && cd build",
		"curl -u bob https://x", "curl -s https://x:8443/a", "curl --user-agent x:y https://x",
		"https://github.com/o/r.git", "git clone https://github.com/o/r.git", "git@github.com:o/r.git",
		"git clone ssh://git@github.com/o/r.git", "git clone https://alice@bitbucket.org/o/r.git",
		"echo hello | wc -l", "echo done | tee log", "docker login -u bob registry", "docker run -p 8080:80 nginx",
		"docker run -u 1000:1000 img", "mysql -u root -p db", "mysql -P3306 -h host db", "ssh -p 2222 host",
		"aws configure set region us-east-1", "npm config set registry https://r.example.com/",
		"git config --global user.name someone", "git config --get user.password",
		"psql -h host -p 5432 db", "sshpass -f pw.txt ssh -p 2222 host", "scp -P 22 a host:b", "tar -xpf a.tar",
	} {
		if got := Line(plain); got != plain {
			t.Errorf("%q is no secret and was changed to %q", plain, got)
		}
	}
}

// The other known shapes and secret names are Removed as the first ones are: GitHub's
// other prefixes, GitLab's, AWS's temporary keys, what follows Basic or Token, and a value
// given to passwd, pwd, credentials or authorization.
func TestScrubTheOtherShapesAndNames(t *testing.T) {
	for _, s := range []string{
		"gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", "ghu_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
		"ghs_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", "ghr_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
		"glpat-AbCdEfGhIjKlMnOpQrSt", "ASIAIOSFODNN7EXAMPLE",
	} {
		if got := Line("echo " + s + " done"); got != "echo [removed] done" {
			t.Errorf("%q keeps its key: %q", s, got)
		}
	}
	for line, want := range map[string]string{
		`curl -H "Authorization: Basic Ym9iOlp4OVF3N0xtMlJ0NQ==" https://x`: `curl -H "Authorization: Basic [removed]" https://x`,
		`curl -H "Authorization: Token Zx9Qw7Lm2Rt5Vb8N" https://x`:         `curl -H "Authorization: Token [removed]" https://x`,
		`PASSWD=Zx9Qw7Lm2Rt5Vb8N ./run`:                                     `PASSWD=[removed] ./run`,
		`//registry.npmjs.org/:_authToken=Zx9Qw7Lm2Rt5Vb8N`:                 `//registry.npmjs.org/:_authToken=[removed]`,
		`export DB_PWD=Zx9Qw7Lm2Rt5Vb8N`:                                    `export DB_PWD=[removed]`,
		`app --credentials Zx9Qw7Lm2Rt5Vb8N`:                                `app --credentials [removed]`,
		`{"authorization": "Zx9Qw7Lm2Rt5Vb8N"}`:                             `{"authorization": [removed]}`,
	} {
		if got := Line(line); got != want {
			t.Errorf("%q\n got %q\nwant %q", line, got, want)
		}
	}
}

// A command written over several lines with a backslash before each line end is read as
// the one command it is, so a password further down is Removed too, and the line breaks
// stay where they were.
func TestScrubAcrossALineContinuation(t *testing.T) {
	const v = "Zx9Qw7Lm2Rt5Vb8N"
	expectScrub(t, map[string]string{
		"curl \\\n  -u bob:" + v + " https://h":                     "curl \\\n  -u bob:[removed] https://h",
		"curl -s \\\r\n  --user bob:" + v + " \\\r\n  https://h":    "curl -s \\\r\n  --user bob:[removed] \\\r\n  https://h",
		"docker login \\\n  -u bob \\\n  -p " + v + " \\\n  reg.io": "docker login \\\n  -u bob \\\n  -p [removed] \\\n  reg.io",
		"mysql -u root \\\n  -p" + v + " db":                        "mysql -u root \\\n  -p[removed] db",
		"tool --password \\\n  " + v + " run":                       "tool --password \\\n  [removed] run",
		"echo " + v + " \\\n  | docker login --password-stdin":      "echo [removed] \\\n  | docker login --password-stdin",
	})
	expectKept(t, "curl \\\n  -s https://h", "ls \\\n  -p /tmp", "mkdir -p \\\n  a/b")
}

// The password flags of other common commands are read as the first ones are: redis-cli
// -a, mongo's -p, ldapsearch's -w, smbclient's user%password, openssl's pass:, zip's -P,
// 7z's -p, gpg's --passphrase, az, oc or cf login -p, vault login, gh secret set --body,
// and htpasswd -b with its family. A prompt asked for (-p alone, -W, -p for a port) is
// left as it is.
func TestScrubMorePasswordFlags(t *testing.T) {
	const v = "Zx9Qw7Lm2Rt5Vb8N"
	expectScrub(t, map[string]string{
		"redis-cli -a " + v + " ping":                                 "redis-cli -a [removed] ping",
		"redis-cli -h h -a Zx9 --no-auth-warning ping":                "redis-cli -h h -a [removed] --no-auth-warning ping",
		"redis-cli -u redis://:" + v + "@h:6379":                      "redis-cli -u redis://:[removed]@h:6379",
		"mongo -u u -p " + v + " h/db":                                "mongo -u u -p [removed] h/db",
		"mongosh -u u -p" + v + " h/db":                               "mongosh -u u -p[removed] h/db",
		"ldapsearch -x -D cn=admin -w " + v + " -b dc=x":              "ldapsearch -x -D cn=admin -w [removed] -b dc=x",
		"ldapadd -x -D cn=admin -w" + v + " -f a.ldif":                "ldapadd -x -D cn=admin -w[removed] -f a.ldif",
		"smbclient //h/s -U bob%" + v:                                 "smbclient //h/s -U bob%[removed]",
		"smbclient -U 'bob%" + v + "' //h/s":                          "smbclient -U 'bob%[removed]' //h/s",
		"openssl enc -aes256 -in a -out b -pass pass:" + v:            "openssl enc -aes256 -in a -out b -pass pass:[removed]",
		"openssl pkcs12 -in a.p12 -passin pass:Zx9 -nodes":            "openssl pkcs12 -in a.p12 -passin pass:[removed] -nodes",
		"openssl req -new -passout 'pass:" + v + "' -out r.csr":       "openssl req -new -passout 'pass:[removed]' -out r.csr",
		"zip -e -P " + v + " a.zip f":                                 "zip -e -P [removed] a.zip f",
		"unzip -P " + v + " a.zip":                                    "unzip -P [removed] a.zip",
		"7z a -p" + v + " a.7z f":                                     "7z a -p[removed] a.7z f",
		"7za x -p\"" + v + "\" a.7z":                                  "7za x -p[removed] a.7z",
		"unrar x -p" + v + " a.rar":                                   "unrar x -p[removed] a.rar",
		"gpg --batch --passphrase " + v + " -d f.gpg":                 "gpg --batch --passphrase [removed] -d f.gpg",
		"gpg --passphrase=" + v + " -c f":                             "gpg --passphrase=[removed] -c f",
		"az login -u bob -p " + v:                                     "az login -u bob -p [removed]",
		"az login --service-principal -u app -p " + v + " --tenant t": "az login --service-principal -u app -p [removed] --tenant t",
		"oc login -u bob -p " + v + " https://h":                      "oc login -u bob -p [removed] https://h",
		"vault login " + v:                                            "vault login [removed]",
		"vault login -no-print s.Zx9Qw7Lm2Rt5":                        "vault login -no-print [removed]",
		"gh secret set NAME --body " + v:                              "gh secret set NAME --body [removed]",
		"gh secret set NAME -b\"" + v + "\" --repo o/r":               "gh secret set NAME -b[removed] --repo o/r",
		"gh secret set NAME --body=" + v:                              "gh secret set NAME --body=[removed]",
		"htpasswd -b .htpasswd bob " + v:                              "htpasswd -b .htpasswd bob [removed]",
		"htpasswd -bc .htpasswd bob " + v + " && cat .htpasswd":       "htpasswd -bc .htpasswd bob [removed] && cat .htpasswd",
		"htpasswd -nbB bob " + v:                                      "htpasswd -nbB bob [removed]",
	})
	expectKept(t,
		"redis-cli -h h ping", "redis-cli --askpass ping", "mongo --host h db", "mongosh -u u -p --host h",
		"ldapsearch -x -W -D cn=admin", "ldapsearch -x -D cn=admin -W uid=bob", "unzip -p a.zip notes.txt | less", "smbclient -U bob //h/s", "openssl enc -pass env:PW -in a", "openssl rsa -passin file:pw.txt -in k",
		"zip -r a.zip dir", "unzip a.zip", "7z a -p a.7z f", "7z x a.7z", "gpg --passphrase-file pw -d f.gpg", "az login", "az login --identity",
		"vault login", "vault login\nls -la", "vault login -method=github", "gh secret set NAME < secret.txt", "gh secret list", "htpasswd .htpasswd bob",
		"htpasswd -c .htpasswd bob", "mongodump --port 27017 --db x", "docker run -p 6379:6379 redis", "smbclient -L h -N",
	)
}

// A token or password given on a here-string or a here-document to a command that reads
// it from its input, the values of a Cookie header, and a PGP private key block are Removed as well.
func TestScrubHereStringsCookiesAndPGPKeys(t *testing.T) {
	const v = "Zx9Qw7Lm2Rt5Vb8N"
	expectScrub(t, map[string]string{
		"gh auth login --with-token <<< " + v:                                                                        "gh auth login --with-token <<< [removed]",
		"gh auth login --with-token <<< \"" + v + "\"":                                                               "gh auth login --with-token <<< [removed]",
		"docker login -u bob --password-stdin reg.io <<<" + v:                                                        "docker login -u bob --password-stdin reg.io <<<[removed]",
		`curl -H "Cookie: session=` + v + `" https://h`:                                                              `curl -H "Cookie: session=[removed]" https://h`,
		`curl -H 'cookie: sid=` + v + `; csrftoken=abc123' https://h`:                                                `curl -H 'cookie: sid=[removed]; csrftoken=[removed]' https://h`,
		"cat <<EOF | docker login --password-stdin\n" + v + "\nEOF":                                                  "cat <<EOF | docker login --password-stdin\n[removed]\nEOF",
		"-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQOYBGXyZ0sBCAC\n=AbCd\n-----END PGP PRIVATE KEY BLOCK-----\nrest": "[removed]\nrest",
	})
	expectKept(t,
		"cat <<< hello", "wc -l <<< \"$text\"", `curl -H "Accept: application/json" https://h`, "the cookie jar is empty",
		"-----BEGIN PGP PUBLIC KEY BLOCK-----\nmQENBFXyZ0s\n-----END PGP PUBLIC KEY BLOCK-----",
	)
}

// What only names a password is not one: a shell variable given where a password goes is
// left, and so are the port of the command sshpass runs and the registry named after
// --password-stdin.
func TestScrubLeavesVariablesAndTheCommandsOwnOptions(t *testing.T) {
	expectKept(t,
		"curl -X POST -u $USER:$PASS https://h", `curl -u "${USER}:${PASS}" h`, "echo $TOKEN | docker login --password-stdin",
		`echo "$CR_PAT" | docker login ghcr.io -u bob --password-stdin`, "npm config set //h/:_authToken \\${NPM_TOKEN}",
		"docker login -u bob -p $REG_PASS reg.io", "sshpass -e ssh -p 2222 u@h", "sshpass -v -e scp -P 2222 a u@h:b",
		"export PGPASSWORD=\"$DB_PW\"",
	)
	// A literal in single quotes is no variable, and a value of its own after it is still Removed.
	expectScrub(t, map[string]string{
		"docker login -u bob -p '$Zx9Qw7Lm2R' reg.io":                          "docker login -u bob -p [removed] reg.io",
		"sshpass -e -p Zx9Qw7Lm2Rt5Vb8N ssh u@h":                               "sshpass -e -p [removed] ssh u@h",
		"curl -u $USER:Zx9Qw7Lm2Rt5Vb8N https://h":                             "curl -u $USER:[removed] https://h",
		"echo Zx9Qw7Lm2Rt5Vb8N | docker login -u bob --password-stdin ghcr.io": "echo [removed] | docker login -u bob --password-stdin ghcr.io",
	})
}

// The family of the round after: curl's proxy user and its cookies, password options of any
// length whose name ends in the secret word (--password, -Password, -storepass, --token),
// credentials given as user:password to more commands, an Authorization header of any
// length, a password piped into sudo -S, passwd --stdin, chpasswd and kinit, a name that is
// password or pass given a value of any length, the config words of poetry, yarn, npm and
// rclone, and the password words of the database, Windows and Java tools.
func TestScrubTheFamilyOfTheRoundAfter(t *testing.T) {
	const v = "Zx9Qw7Lm2Rt5Vb8N"
	expectScrub(t, map[string]string{
		"curl --proxy-user bob:" + v + " https://h":                                        "curl --proxy-user bob:[removed] https://h",
		"curl -U bob:" + v + " https://h":                                                  "curl -U bob:[removed] https://h",
		"curl -K - <<< 'user = \"alice:" + v + "\"'":                                       "curl -K - <<< 'user = \"alice:[removed]\"'",
		"curl -b \"session=" + v + "\" h":                                                  "curl -b \"session=[removed]\" h",
		"curl --cookie \"connect.sid=" + v + "\" h":                                        "curl --cookie \"connect.sid=[removed]\" h",
		"curl -H \"api-key: Zx9\" h":                                                       "curl -H \"api-key: [removed]\" h",
		"curl \"https://h/x?sig=" + v + "&se=2025\"":                                       "curl \"https://h/x?sig=[removed]&se=2025\"",
		"curl -d '{\"password\": \"Zx9\"}' h":                                              "curl -d '{\"password\": [removed]}' h",
		"curl --data-urlencode \"pass=" + v + "\" h":                                       "curl --data-urlencode \"pass=[removed]\" h",
		"curl -H \"Authorization: Basic Zx9short\" h":                                      "curl -H \"Authorization: Basic [removed]\" h",
		"curl -H 'Authorization: Bearer Zx9short' h":                                       "curl -H 'Authorization: Bearer [removed]' h",
		"git config --global http.extraHeader \"Authorization: Bearer Zx9tok\"":            "git config --global http.extraHeader \"Authorization: Bearer [removed]\"",
		"wget --password Zx9p1 https://h":                                                  "wget --password [removed] https://h",
		"helm repo add x https://h --username bob --password Zx9p1":                        "helm repo add x https://h --username bob --password [removed]",
		"kubectl config set-credentials bob --token Zx9p1":                                 "kubectl config set-credentials bob --token [removed]",
		"influx -username bob -password " + v:                                              "influx -username bob -password [removed]",
		"clickhouse-client --password=Zx9":                                                 "clickhouse-client --password=[removed]",
		"nuget sources add -Name x -Source h -Username bob -Password " + v:                 "nuget sources add -Name x -Source h -Username bob -Password [removed]",
		"keytool -storepass " + v + " -list":                                               "keytool -storepass [removed] -list",
		"jarsigner -storepass " + v + " a.jar k":                                           "jarsigner -storepass [removed] a.jar k",
		"keytool -list -keystore k -storepass:env X -keypass " + v:                         "keytool -list -keystore k -storepass:env X -keypass [removed]",
		"mysqlsh root:" + v + "@localhost":                                                 "mysqlsh root:[removed]@localhost",
		"mysqlsh --uri root:" + v + "@localhost":                                           "mysqlsh --uri root:[removed]@localhost",
		"skopeo copy --src-creds bob:" + v + " docker://a docker://b":                      "skopeo copy --src-creds bob:[removed] docker://a docker://b",
		"skopeo copy --dest-creds=bob:" + v + " docker://a docker://b":                     "skopeo copy --dest-creds=bob:[removed] docker://a docker://b",
		"http -a bob:" + v + " GET h":                                                      "http -a bob:[removed] GET h",
		"http --auth bob:" + v + " GET h":                                                  "http --auth bob:[removed] GET h",
		"lftp -u bob," + v + " h":                                                          "lftp -u bob,[removed] h",
		"npm config set _auth " + v:                                                        "npm config set _auth [removed]",
		"yarn config set npmAuthToken " + v:                                                "yarn config set npmAuthToken [removed]",
		"poetry config http-basic.pypi bob " + v:                                           "poetry config http-basic.pypi bob [removed]",
		"poetry config pypi-token.pypi " + v:                                               "poetry config pypi-token.pypi [removed]",
		"rclone config create x s3 secret_access_key " + v:                                 "rclone config create x s3 secret_access_key [removed]",
		"dotnet nuget add source h -u bob -p " + v:                                         "dotnet nuget add source h -u bob -p [removed]",
		"twine upload -u __token__ -p " + v + " dist/*":                                    "twine upload -u __token__ -p [removed] dist/*",
		"git clone \"https://bob:Zx9 pass@github.com/o/r\"":                                "git clone \"https://bob:[removed]@github.com/o/r\"",
		"echo " + v + " | sudo -S apt install x":                                           "echo [removed] | sudo -S apt install x",
		"echo \"" + v + "\" | sudo -S ls":                                                  "echo [removed] | sudo -S ls",
		"echo " + v + " | passwd --stdin bob":                                              "echo [removed] | passwd --stdin bob",
		"echo \"bob:" + v + "\" | chpasswd":                                                "echo [removed] | chpasswd",
		"echo " + v + " | kinit bob":                                                       "echo [removed] | kinit bob",
		"echo \"bob:" + v + "\" | base64":                                                  "echo \"bob:[removed]\" | base64",
		"echo " + v + " > ~/.token":                                                        "echo [removed] > ~/.token",
		"echo \"machine h login bob password " + v + "\" >> ~/.netrc":                      "echo \"machine h login bob password [removed]\" >> ~/.netrc",
		"export AUTH=" + v:                                                                 "export AUTH=[removed]",
		"export SESSION=" + v:                                                              "export SESSION=[removed]",
		"export COOKIE=" + v:                                                               "export COOKIE=[removed]",
		"export TOKEN=$(echo " + v + ")":                                                   "export TOKEN=[removed]",
		"psql \"host=h user=u password=Zx912\"":                                            "psql \"host=h user=u password=[removed]\"",
		"password = \"Zx912\"":                                                             "password = [removed]",
		"db:\n  password: Zx912\n":                                                         "db:\n  password: [removed]\n",
		"password: |\n  " + v + "\n":                                                       "password: |\n  [removed]\n",
		"[db]\npass = " + v + "\n":                                                         "[db]\npass = [removed]\n",
		"<password>" + v + "</password>":                                                   "<password>[removed]</password>",
		"redis-cli AUTH " + v:                                                              "redis-cli AUTH [removed]",
		"redis-cli -h h AUTH bob " + v:                                                     "redis-cli -h h AUTH [removed]",
		"mount -t cifs //h/s /mnt -o user=bob,pass=" + v:                                   "mount -t cifs //h/s /mnt -o user=bob,pass=[removed]",
		"kubectl create secret generic x --from-literal=api=" + v:                          "kubectl create secret generic x --from-literal=api=[removed]",
		"kubectl create secret generic x --from-literal=a=" + v + " --from-literal=b=" + v: "kubectl create secret generic x --from-literal=a=[removed] --from-literal=b=[removed]",
		"vault kv put secret/x value=" + v + " other=" + v:                                 "vault kv put secret/x value=[removed] other=[removed]",
		"ssh-keygen -N " + v + " -f k":                                                     "ssh-keygen -N [removed] -f k",
		"ssh-keygen -p -P Zx9old -N Zx9new -f k":                                           "ssh-keygen -p -P [removed] -N [removed] -f k",
		"nmcli dev wifi connect x password " + v:                                           "nmcli dev wifi connect x password [removed]",
		"wpa_passphrase ssid " + v:                                                         "wpa_passphrase ssid [removed]",
		"net use \\\\h\\s " + v + " /user:bob":                                             "net use \\\\h\\s [removed] /user:bob",
		"useradd -p " + v + " bob":                                                         "useradd -p [removed] bob",
		"usermod -p " + v + " bob":                                                         "usermod -p [removed] bob",
		"hydra -l bob -p " + v + " ssh://h":                                                "hydra -l bob -p [removed] ssh://h",
		"psexec \\\\h -u bob -p " + v + " cmd":                                             "psexec \\\\h -u bob -p [removed] cmd",
		"xfreerdp /u:bob /p:" + v + " /v:h":                                                "xfreerdp /u:bob /p:[removed] /v:h",
		"snowsql -a acc -u bob -p " + v:                                                    "snowsql -a acc -u bob -p [removed]",
		"sqlcmd -S h -U sa -P " + v:                                                        "sqlcmd -S h -U sa -P [removed]",
		"sqlcmd -S h -U sa -P" + v:                                                         "sqlcmd -S h -U sa -P[removed]",
		"bcp t out f -S h -U sa -P " + v:                                                   "bcp t out f -S h -U sa -P [removed]",
		"sqlplus bob/" + v + "@h:1521/svc":                                                 "sqlplus bob/[removed]@h:1521/svc",
		"expdp bob/" + v + " directory=x":                                                  "expdp bob/[removed] directory=x",
		"rabbitmqctl add_user bob " + v:                                                    "rabbitmqctl add_user bob [removed]",
		"rabbitmqctl change_password bob " + v:                                             "rabbitmqctl change_password bob [removed]",
		"mc alias set x https://h ACCESSKEY " + v:                                          "mc alias set x https://h ACCESSKEY [removed]",
	})
	expectKept(t,
		"curl -U - https://h", "curl -b cookies.txt h", "curl -H \"Accept: text/plain\" h", "curl \"https://h/x?page=2&sort=asc\"",
		"python train.py --token-budget 4096 --max-tokens 1000000", "--password-stdin",
		"keytool -list -storepass:env X", "sudo -s", "echo hello | sudo tee /etc/x", "echo done | passwd -S bob",
		"echo $PW | sudo -S ls", "git commit -m \"second pass: refactor\"", "grep -r \"password:\" src/", "cut -d: -f1 /etc/passwd",
		"redis-cli config set requirepass \"\"", "redis-cli ping", "mount -o ro /dev/sda1 /mnt", "kubectl create configmap x --from-literal=a=b",
		"vault kv get secret/x", "ssh-keygen -t ed25519 -f k", "nmcli dev wifi list", "useradd -m bob", "sqlcmd -S h -E",
		"sqlplus / as sysdba", "rabbitmqctl list_users", "mc ls x", "echo hi > out.txt", "mysql -u root -p -e \"show databases\"",
		"export SESSION_ID=abc", "helm upgrade x --set-string password=$(cat f)", "export TOKEN=$(cat ~/.t)", "net use * /delete", "http GET h",
	)
}

// expectScrub checks that each line is scrubbed to what it should be, and that a scrubbed line
// stays as it is when scrubbed again.
func expectScrub(t *testing.T, cases map[string]string) {
	t.Helper()
	for line, want := range cases {
		if got := Line(line); got != want {
			t.Errorf("%q\n got %q\nwant %q", line, got, want)
		}
		if again := Line(want); again != want {
			t.Errorf("%q scrubbed again is %q", want, again)
		}
	}
}

// expectKept checks that lines with no secret in them are left as they are.
func expectKept(t *testing.T, lines ...string) {
	t.Helper()
	for _, plain := range lines {
		if got := Line(plain); got != plain {
			t.Errorf("%q is no secret and was changed to %q", plain, got)
		}
	}
}
