// Package scrub takes keys, tokens and passwords out of a line before the hub says it in a
// message to master. Each is replaced by [removed]; the rest of the line stays, so it still says
// what was meant.
package scrub

import (
	"regexp"
	"strings"
)

// Removed stands where a key, a token or a password was.
const Removed = "[removed]"

// secretName matches a name that says its value is secret: key, token, secret, password
// and their like as a whole part of the name (API_KEY, db.password, client-secret), not
// as letters inside another word (keyboard, tokenizer).
const secretName = `_?(?:(?:[A-Za-z0-9]+[_.-])*(?:` + secretWord + `)(?:[_.-][A-Za-z0-9]+)*|(?:[A-Za-z0-9]+[_.-])*` + camelSecret + `)`

// camelSecret matches a name written in camelCase whose last part says its value is
// secret (clientSecret, accessToken, refreshToken, dbPassword, privateKey, apiKey), read
// with its letters' case whatever the pattern around it says: keyboardLayout or
// tokenizerName end in no such part.
const camelSecret = `(?-i:[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)*?(?:Secret|Token|Password|Passwd|Passphrase|Pwd|Credentials?|ApiKey|PrivateKey|SecretKey|AccessKey|SigningKey|ClientKey)|(?:private|secret|api|access|signing|client)Key)`

// secretWord is the part of a name that says its value is secret.
const secretWord = `api[_-]?key|apikey|access[_-]?key|key|token|authtoken|secret|password|passwd|passphrase|pwd|credentials?|authorization`

// envSecretName matches a name written as environment variables are (upper case, parts
// joined by _) that is made of a secret word and what goes before it, glued or not:
// PGPASSWORD, SSHPASS, DB_PASS, GH_TOKEN, REDISCLI_AUTH, MYSQL_PWD, AUTH, COOKIE,
// SESSION. Such a name is
// certain, so its value goes however short it is.
const envSecretName = `(?:(?:[A-Z][A-Z0-9]*_)*[A-Z0-9]*(?:PASSWORD|PASSWD|PASSPHRASE|PASS|TOKEN|SECRET)|(?:[A-Z][A-Z0-9]*_)*(?:CREDS|CREDENTIALS|PW)|(?:[A-Z][A-Z0-9]*_)+PWD|(?:[A-Z][A-Z0-9]*_)*(?:AUTH|COOKIE|SESSION))`

// value is one word of a command line: quoted, or up to a space or the end of the command.
const value = `(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&;|)]+)`

// valueNoDash is such a word that is not the command's next option, for an option whose
// value may be left out (it then asks for it).
const valueNoDash = `(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&;|)-][^\s"'&;|)]*)`

// subshell is a value written as what echo or printf puts out: $(echo value). It is taken
// whole. Another command's output ($(cat f)) names where the value is, and is left.
const subshell = `(?:\$\((?:echo|printf)[ \t][^)\n]*\)|\x60(?:echo|printf)[ \t][^\x60\n]*\x60)`

// among is the command's other words, if any, before the option a rule looks for.
const among = `(?:[^|;&\n]*?\s)?`

// A rule takes out of a line what the groups of its pattern hold, each replaced by
// [removed], and keeps the rest of the line. A rule with inner takes out, inside each
// group, only what the groups of inner hold; a match that unless matches is left.
type rule struct {
	re, inner, unless *regexp.Regexp
}

func cutting(pattern string) rule { return rule{re: regexp.MustCompile(pattern)} }

var rules = []rule{
	// A private key, the whole block (or what there is of it), PGP's as well.
	cutting(`(-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$))`),
	// Keys and tokens known by their shape.
	cutting(`\b((?:sk|pk|rk)-[A-Za-z0-9_-]{16,})`),
	cutting(`\b(gh[pousr]_[A-Za-z0-9]{20,})`),
	cutting(`\b(github_pat_[A-Za-z0-9_]{20,})`),
	cutting(`\b(glpat-[A-Za-z0-9_-]{16,})`),
	cutting(`\b(xox[abeoprs]-[A-Za-z0-9-]{10,})`),
	cutting(`\b((?:AKIA|ASIA)[0-9A-Z]{16})\b`),
	cutting(`\b(AIza[0-9A-Za-z_-]{30,})`),
	cutting(`\b(hf_[A-Za-z0-9]{20,})`),
	cutting(`\b(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})`),
	cutting(`\b((?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,})`),
	cutting(`\b(npm_[A-Za-z0-9]{30,})`),
	// A Telegram bot's token, in its address or alone, and a Slack webhook's path.
	cutting(`\bapi\.telegram\.org/(?:file/)?bot([^/\s"']+)`),
	cutting(`\b(\d{8,12}:AA[A-Za-z0-9_-]{30,})`),
	cutting(`\bhooks\.slack\.com/(?:services|workflows|triggers)/([A-Za-z0-9/_-]+)`),
	// What follows Bearer, Basic or Token in a header.
	cutting(`(?i)\b(?:bearer|basic|token|qqbot)\s+([A-Za-z0-9._~+/=-]{12,})`),
	// A password inside an address: scheme://user:password@host (the user may be empty).
	cutting(`[A-Za-z][A-Za-z0-9+.-]*://[^\s/:@]*:([^\s/@]+)@`),
	// The credentials of an Authorization header, however short, after its scheme word.
	// A scheme word that is not one of these (QQBot) stays, and the token after it goes.
	cutting(`(?i)\bauthorization["']?\s*[=:]\s*["']?(?:(?:bearer|basic|token|digest|negotiate)[ \t]+([^\s"'\x60,;\n]+)|[A-Za-z][A-Za-z0-9_-]*[ \t]+(\[removed\]|[A-Za-z0-9._~+/=-]{8,})|([^\s"'\x60,;\n]+))`),
	// A value given to a name that says it is secret: NAME=value, name: "value", "name": "value".
	{re: regexp.MustCompile(`(?i)\b` + secretName + `["']?\s*[=:]\s*(` + subshell + `|"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"'&;,|)}]{6,})`), unless: regexp.MustCompile(`(?i)^authorization["']?\s*[=:]\s*["']?(?:bearer|basic|token|digest|negotiate)$`)},
	// A value given to password, passwd or passphrase themselves, or to pass with =, however
	// short: password = "x", "password": "x", password=x in a connection string, pass=x.
	cutting(`(?i)\b(?:password|passwd|passphrase)["']?[ \t]*[=:][ \t]*(` + subshell + `|"[^"\n]+"|'[^'\n]+'|[^\s"'&;,|)}$][^\s"'&;,|)}]*)`),
	cutting(`(?i)\bpass[ \t]*=[ \t]*(` + subshell + `|"[^"\n]+"|'[^'\n]+'|[^\s"'&;,|)}$][^\s"'&;,|)}]*)`),
	// The same in a block written under the name on the lines after it (YAML's | and >).
	cutting(`(?i)\b(?:password|passwd|passphrase|secret|token|api[_-]?key)["']?[ \t]*:[ \t]*[|>][-+]?[ \t]*\n[ \t]+([^\n]+)`),
	// And between tags of that name: <password>x</password>.
	cutting(`(?i)<(?:password|passwd|pass|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|client[_-]?secret)>([^<\n]+)</`),
	// An option whose name ends in password, passwd, passphrase, pass, token, storepass or
	// keypass, however short its value: --password x, -Password x, --token=x, -storepass x.
	// An option that asks for it (--ask-pass, --no-password) takes no value, and a value
	// that names where the password is (env:, file:, fd:, pass:, stdin) is no password.
	{re: regexp.MustCompile(`(?i)(?:^|[\s"'])-{1,2}(?:[a-z0-9]+[-_])*(?:password|passwd|passphrase|storepass|keypass|pass|token)(?:[ \t]+|=)(` + valueNoDash + `)`),
		unless: regexp.MustCompile(`(?i)-(?:ask|no|prompt|use|with|show|require|reset|change|generate|random)[-_]|(?:\s|=)["']?(?:env|file|fd|pass):\S*$|(?:\s|=)stdin$`)},
	// The same as a command's option: --api-key value, --password=value.
	// (--password-stdin takes no value: the word after it on its line is the command's own.)
	{re: regexp.MustCompile(`(?i)--` + secretName + `(?:\s+|=)("[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"'&;,|)-][^\s"'&;,|)]{5,})`), unless: regexp.MustCompile(`(?i)^--\S*-stdin[ \t]`)},
	// A value given to an environment-style secret name, however short: PGPASSWORD=value,
	// and "PGPASSWORD": "value" as a JSON key.
	cutting(`\b` + envSecretName + `=(` + subshell + `|"[^"\n]+"|'[^'\n]+'|[^\s"'&;,|)$][^\s"'&;,|)]*)`),
	cutting(`"` + envSecretName + `"\s*:\s*("[^"\n]+"|[^\s"'&;,|)}]+)`),

	// A password or a token where a command takes one, whatever it looks like.
	// curl's user:password (-u, --user).
	cutting(`\b(?i:curl)\s` + among + `(?:-[uU]\s*|--(?:proxy-)?user[\s=]+)(?:"[^\s:"]*:([^"\n]+)"|'[^\s:']*:([^'\n]+)'|[^\s:"']*:([^\s"'&;|)]+))`),
	// mysql's and mariadb's password glued to -p (-p alone asks for it, and -P is a port).
	cutting(`\b(?:mysql|mysqldump|mysqladmin|mysqlimport|mysqlshow|mysqlcheck|mysqlpump|mariadb|mariadb-dump|mariadb-admin)\s` + among + `-p(` + value + `)`),
	// The password of a login: docker login -p value, and the same of az, oc and cf.
	cutting(`\b(?:docker|podman|helm|nerdctl|buildah|skopeo|oras|crane|az|oc|cf)\s[^|;&\n]*?\blogin\s` + among + `-p(?:\s+|=)?(` + value + `)`),
	// sshpass -p value, among sshpass's own options (not the -p of the command it runs;
	// -e, -v, -h and -V take no value).
	cutting(`\bsshpass\s+(?:-[evhV]+\s+|-[^pevhV\s]\S*\s+(?:[^\s-]\S*\s+)?)*-p\s*(` + value + `)`),
	// A value given to a secret name the shell's way, with no =: export NAME value (csh's
	// setenv, fish's set -x, Windows' setx). A second NAME of upper case is a name exported.
	{re: regexp.MustCompile(`\b(?:export|setenv|setx|set[ \t]+-[gUx]+)[ \t]+(?:(?i:` + secretName + `)|` + envSecretName + `)[ \t]+(` + subshell + `|"[^"\n]+"|'[^'\n]+'|[^\s"'&;|)$=][^\s"'&;|)]*)`),
		unless: regexp.MustCompile(`[ \t][A-Z_][A-Z0-9_]*$`)},
	// wandb's and ngrok's tokens given as a word.
	cutting(`\bwandb\s+login\s+(?:--?\S+\s+)*(` + valueNoDash + `)`),
	cutting(`\bngrok\s+(?:config\s+add-authtoken|authtoken)\s+(` + valueNoDash + `)`),
	// openssl's -k password.
	cutting(`\bopenssl\s` + among + `-k\s+(` + valueNoDash + `)`),
	// What is given on a here-string to sudo -S.
	cutting(`\bsudo\s` + among + `-[A-Za-z]*S[A-Za-z]*\b[^|;&\n]*?<<<[ \t]*(` + value + `)`),
	// A secret name given as a word to a config set: aws configure set aws_secret_access_key
	// value, npm config set //registry/:_authToken value, git config user.password value.
	cutting(`(?:\bconfig(?:ure)?\s+set|\bgit\s+config)\s+(?:--?[A-Za-z][\w-]*(?:[ =][^\s-]\S*)?\s+)*["']?(?:(?:[^\s"'=]*[_.:/-])?(?i:` + secretWord + `|_auth)|[^\s"'=]*[a-z0-9](?:Token|Password|Secret|Key|Auth))["']?(?:\s+|=)(` + value + `)`),
	// A token as the user of an address, with no password: https://token@host.
	cutting(`[A-Za-z][A-Za-z0-9+.-]*://([A-Za-z0-9_-]{16,})@`),
	// What is echoed into a command that reads its password or token from its input.
	cutting(`\b(?:echo(?:\s+-[neE]+)*|printf(?:\s+(?:'[^'\n]*%[^'\n]*'|"[^"\n]*%[^"\n]*"|%\S*))?)\s+(` + value + `(?:[ \t]+` + value + `)*)[ \t]*\|(?:[^|;&\n]*?\s(?:--password-stdin|--with-token)\b|[ \t]*(?:sudo\s(?:[^|;&\n]*?\s)?-[A-Za-z]*S[A-Za-z]*\b|passwd\s(?:[^|;&\n]*?\s)?--stdin\b|chpasswd\b|kinit\b))`),
	// What is given on a here-string to such a command: gh auth login --with-token <<< value.
	cutting(`(?:--password-stdin|--with-token)\b[^|;&\n]*?<<<[ \t]*(` + value + `)`),
	// redis-cli -a value (or --pass value).
	cutting(`\bredis-cli\s` + among + `(?:-a|--pass)\s+(` + value + `)`),
	// mongo's and mongosh's -p value (-p alone asks for it).
	cutting(`\b(?:mongo|mongosh|mongodump|mongorestore|mongoexport|mongoimport|mongostat|mongotop|mongofiles)\s` + among + `-p(?:\s+|=)?(` + valueNoDash + `)`),
	// ldapsearch's and the other ldap tools' -w value (-W asks for it).
	cutting(`\bldap(?:search|add|modify|delete|whoami|passwd|compare|modrdn|exop|url)\s` + among + `-w\s*(` + valueNoDash + `)`),
	// smbclient's -U user%password.
	cutting(`\b(?:smbclient|rpcclient|smbcacls|smbget|smbmap|smbtree)\s` + among + `(?:-U\s*|--user[\s=]+)(?:"[^\s%"]*%([^"\n]+)"|'[^\s%']*%([^'\n]+)'|[^\s%"']*%([^\s"'&;|)]+))`),
	// openssl's -pass, -passin, -passout pass:value.
	cutting(`(?:^|\s)-(?:passin|passout|password|pass)\s+(?:"pass:([^"\n]+)"|'pass:([^'\n]+)'|pass:([^\s"'&;|)]+))`),
	// zip's and unzip's -P value.
	cutting(`\b(?:zip|unzip|zipcloak)\s` + among + `-P\s*(` + valueNoDash + `)`),
	// 7z's and rar's password glued to -p (-p alone asks for it).
	cutting(`\b(?:7z|7za|7zr|7zz|rar|unrar)\s` + among + `-p(` + value + `)`),
	// The token given to vault login as its word.
	cutting(`\bvault[ \t]+login[ \t]+(?:-\S+[ \t]+)*("[^"\n]*"|'[^'\n]*'|[^\s"'&;|)=-][^\s"'&;|)=]*)(?:[\s;&|)]|$)`),
	// gh secret set NAME --body value (or -b value).
	cutting(`\bgh\s+secret\s+set\s` + among + `(?:--body(?:\s+|=)|-b\s*)(` + value + `)`),
	// htpasswd -b's password, its last word (-bc, -nb and the like as well).
	cutting(`\bhtpasswd\s` + among + `-[A-Za-z]*b[A-Za-z]*\s` + among + `(` + value + `)[ \t]*(?:$|[|;&)\n])`),
	// A password in a quoted address, spaces and all: "https://bob:pass word@host".
	cutting(`"[A-Za-z][A-Za-z0-9+.-]*://[^\s/:@"]*:([^"/@\n]+)@`),
	// curl's config on a here-string: curl -K - <<< 'user = "bob:password"'.
	cutting(`\bcurl\s[^\n]*?<<<[^\n]*?\b(?:proxy-)?user[ \t]*=[ \t]*["']?[^\s:"']*:([^"'\n]+)`),
	// curl's cookies, -b and --cookie: each value (a cookie file, with no =, is left).
	{re: regexp.MustCompile(`\bcurl\s` + among + `(?:-b|--cookie)(?:\s+|=)("[^"\n]*"|'[^'\n]*'|[^\s"'&;|)]+)`), inner: regexp.MustCompile(`=([^;\s"']+)`)},
	// A header named for a key or token, however short: -H "api-key: x".
	cutting(`(?i)-H\s*["'](?:[A-Za-z0-9]+-)*(?:api-?key|apikey|token|secret|password)[ \t]*:[ \t]*([^"'\n]+)`),
	// A signature or token in an address's query: ?sig=x, &token=x, ?X-Amz-Signature=x.
	cutting(`(?i)[?&](?:sig|signature|x-amz-signature|x-amz-security-token|x-amz-credential|x-goog-signature|x-goog-credential|token|access_token|api_key|apikey|key|secret|password)=([^&\s"'#]+)`),
	// user:password given to mysqlsh, skopeo's --creds, httpie's -a and lftp's -u.
	cutting(`\bmysqlsh\s` + among + `(?:--uri[\s=]+)?["']?(?:[A-Za-z][A-Za-z0-9+.-]*://)?[^\s:@/"']+:([^\s@"']+)@`),
	cutting(`(?i)--(?:src-|dest-)?creds(?:\s+|=)["']?[^\s:"']*:([^\s"'&;|)]+)`),
	cutting(`\bhttps?\s` + among + `(?:-a|--auth)(?:\s+|=)["']?[^\s:"']*:([^\s"'&;|)]+)`),
	cutting(`\blftp\s` + among + `-u\s+["']?[^\s,"']*,([^\s"'&;|)]+)`),
	// poetry's http-basic password and pypi token.
	cutting(`\bpoetry\s+config\s+(?:--\S+\s+)*(?:http-basic\.\S+\s+` + value + `\s+(` + value + `)|pypi-token\.\S+\s+(` + value + `))`),
	// rclone config's secret words.
	{re: regexp.MustCompile(`\brclone\s+config\s+(?:create|update|password)\s+([^|;&\n]+)`), inner: regexp.MustCompile(`(?:^|\s)[a-z_]*(?:secret|password|pass|token)[a-z_]*[ \t=]+([^\s"'=]\S*)`)},
	// -p of nuget, twine, useradd, usermod, hydra, psexec and snowsql; -P of sqlcmd and bcp.
	cutting(`\b(?:dotnet\s+nuget|nuget|twine|useradd|usermod|hydra|psexec(?:\.exe)?|paexec|snowsql)\s` + among + `(?:-p|--password)(?:\s+|=)(` + valueNoDash + `)`),
	cutting(`\b(?:sqlcmd|bcp|osql|isql)\s` + among + `-P\s*(` + valueNoDash + `)`),
	// What is piped into a password-reading command, and bob:password piped to base64.
	cutting(`\becho(?:\s+-[neE]+)*\s+["']?[^\s:"']+:([^\s"']+)["']?[ \t]*\|[ \t]*base64\b`),
	// What is echoed into a file named for a token, key or password, and a .netrc's password.
	cutting(`\becho(?:\s+-[neE]+)*\s+(` + value + `)[ \t]*>>?[ \t]*\S*(?i:token|secret|passw|pass|key|credential|\.pgpass|\.npmrc)\S*`),
	cutting(`\bmachine\s+\S+\s+login\s+\S+\s+password\s+([^\s"']+)`),
	// redis-cli's AUTH [user] password.
	cutting(`\bredis-cli\s` + among + `(?i:auth)[ \t]+(` + value + `(?:[ \t]+` + value + `)*)`),
	// The literals of a secret: kubectl create secret ... --from-literal=name=value.
	{re: regexp.MustCompile(`\bsecret\b([^|;&\n]*--from-literal[^|;&\n]*)`), inner: regexp.MustCompile(`--from-literal(?:=|\s+)["']?[^=\s"']+=([^\s"'&;|)]+)`)},
	// vault kv put's name=value pairs.
	{re: regexp.MustCompile(`\bvault\s+(?:kv\s+)?(?:put|patch|write)\s+([^|;&\n]+)`), inner: regexp.MustCompile(`(?:^|\s)[A-Za-z0-9_][A-Za-z0-9_.-]*=(` + value + `)`)},
	// ssh-keygen's -N and -P.
	{re: regexp.MustCompile(`\bssh-keygen\s([^|;&\n]+)`), inner: regexp.MustCompile(`(?:^|\s)-[NP][ \t]*(` + valueNoDash + `)`)},
	// The password words of nmcli, wpa_passphrase, net use, freerdp, sqlplus and its kin,
	// rabbitmqctl and mc.
	cutting(`\bnmcli\s` + among + `(?:password|wifi-sec\.psk|802-1x\.password|wifi-sec\.wep-key0)\s+(` + value + `)`),
	cutting(`\bwpa_passphrase\s+` + value + `\s+(` + value + `)`),
	cutting(`\bnet\s+use\s+\S+\s+("[^"\n]*"|[^\s/*"'][^\s]*)`),
	cutting(`\b(?:[xw]freerdp\d?|sdl-freerdp)\s` + among + `/p:("[^"\n]*"|[^\s"']+)`),
	cutting(`\b(?:sqlplus|sqlldr|expdp|impdp|rman|dgmgrl)\s+(?:-\S+\s+)*["']?[A-Za-z0-9_$#]+/([^\s@"'/]+)`),
	cutting(`\brabbitmqctl\s` + among + `(?:add_user|change_password)\s+` + value + `\s+(` + value + `)`),
	cutting(`\bmc\s+(?:alias\s+set|config\s+host\s+add)\s+` + value + `\s+` + value + `\s+` + value + `\s+(` + value + `)`),
	// The values of a Cookie header.
	{re: regexp.MustCompile(`(?i)\bcookie:[ \t]*([^"'\n]+)`), inner: regexp.MustCompile(`=([^;\s"']+)`)},
}

// isVariable matches a shell variable given where a value goes ($PASS, "${TOKEN}"): it
// only names the value, so it is left.
var isVariable = regexp.MustCompile(`^\\?"?\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})"?$`)

// continued is a backslash before a line end: the command goes on on the next line.
var continued = strings.NewReplacer("\\\r\n", "   ", "\\\n", "  ")

// Line takes the keys, tokens and passwords out of a line and leaves the rest as it was.
func Line(s string) string {
	if s == "" {
		return s
	}
	for _, r := range rules {
		s = r.cut(s)
	}
	return s
}

// cut removes from s what the groups of each match of the rule hold (or, with inner, what
// the groups of inner hold inside them). A command written over several lines is matched
// as the one line it is: each backslash and line end is read as spaces, and kept.
func (r rule) cut(s string) string {
	t := continued.Replace(s) // as long as s, so a place in t is the same place in s
	matches := r.re.FindAllStringSubmatchIndex(t, -1)
	if matches == nil {
		return s
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		if r.unless != nil && r.unless.MatchString(t[m[0]:m[1]]) {
			continue
		}
		for g := 2; g+1 < len(m); g += 2 {
			if m[g] < 0 || isVariable.MatchString(s[m[g]:m[g+1]]) {
				continue
			}
			b.WriteString(s[last:m[g]])
			if r.inner != nil {
				b.WriteString(rule{re: r.inner}.cut(s[m[g]:m[g+1]]))
			} else {
				b.WriteString(Removed)
			}
			last = m[g+1]
		}
	}
	b.WriteString(s[last:])
	return b.String()
}
