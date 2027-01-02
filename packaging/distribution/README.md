# Central Windows distribution

This supersedes private network distribution for the global channel. Only final signed metadata
and installers are public. Do not put data, credentials, signing inputs or release notes containing secrets there.
Use a dedicated commercial AWS account or isolated stack with billing approval, no VPN account dependencies.
Use AWS CLI v2 with s3api put-object --if-match and --if-none-match, Node 22 and repository dependencies.
Keep SSO credentials in the AWS CLI profile store, outside this checkout.

## One-time infrastructure (authorized AWS administrator)

Use an existing stack deployment role or an administrator to create the stack. No IAM roles are created.
The stack needs S3 bucket creation, versioning, ownership controls, public access block and bucket policy
management, CloudFront origin access control and distribution creation/read/update and associated
CloudFormation stack operations. Keep stack administration separate from the release profile.
Enable stack termination protection. The origin bucket and distribution must remain stable.

~~~powershell
aws configure sso --profile ndg-admin
aws sso login --profile ndg-admin
$env:AWS_REGION = Read-Host 'Approved AWS region'
aws cloudformation deploy --profile ndg-admin --stack-name neverdark-updates --template-file packaging/distribution/aws.yml
if ($LASTEXITCODE) { throw 'Stack deployment failed' }
aws cloudformation update-termination-protection --profile ndg-admin --stack-name neverdark-updates --enable-termination-protection
aws cloudformation describe-stacks --profile ndg-admin --stack-name neverdark-updates --query 'Stacks[0].[StackId,Outputs]'
~~~

Use the returned Bucket and StackId to scope the publishing permission set. Grant only
cloudformation:DescribeStacks on the exact stack ARN and s3:GetObject and s3:PutObject on
arn:aws:s3:::BUCKET/windows/update-manifest.json and
arn:aws:s3:::BUCKET/windows/Neverdark-Gateway-Setup-*.exe.
No delete, list, ACL, policy, CDN administration or signing key export. Require MFA for the publishing role.
Keep the separate signer restricted to Ed25519 signing with the existing key fingerprint 0a9c24546d6460de.
The template permits CloudFront origin reads only for this distribution and the two name patterns.
Do not add other writers, object expiration or transformations. Retain all referenced installers.

## Release operator

Configure the publisher profile once with aws configure sso --profile ndg-publish.
Use the stack region, exact StackId ARN and Feed output. Keep the same channel for every release.
Run from the repository root in a clean release session, without credential environment overrides.

~~~powershell
$env:AWS_PROFILE = 'ndg-publish'
$env:AWS_REGION = Read-Host 'Stack region'
aws sso login --profile ndg-publish
$env:NDG_STACK_ID = Read-Host 'StackId ARN'
$env:NDG_DISTRIBUTION_URL = Read-Host 'Feed output'
$version = '0.2.5'
$exe = "$HOME\Downloads\Neverdark-Gateway-Setup-$version.exe"
$work = Join-Path $HOME ("ndg-release-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
function Invoke-NdgRelease([string]$Action) {
  node --import tsx scripts/central-channel.mjs $Action $version $exe $work
  if ($LASTEXITCODE) { throw 'Stop and check release state' }
}
Invoke-NdgRelease prepare
~~~

Review unsigned.json, the installer file version, architecture, size and independently approved digest.
Have the existing signing operator sign canonical.bin directly using Ed25519, no prehash.
Return the 64-byte detached signature as signature.bin to the work directory. Do not share keys.
Alternatively use the authorized offline update:sign workflow on unsigned.json and return
update-manifest.json directly, omitting attach. Never sign an unreviewed candidate.

~~~powershell
Invoke-NdgRelease attach
Invoke-NdgRelease verify
$env:NDG_APPROVED_SHA256 = '8e5b29e25806b6e8454db0c3a099163cf65a3485b5f924d033f98c4fea3c4597'
Invoke-NdgRelease bootstrap
Invoke-NdgRelease check
~~~

Bootstrap only creates a previously absent manifest. For subsequent stable versions set the new
version and approved lowercase digest, prepare and sign in a fresh directory, then use
Invoke-NdgRelease publish instead of bootstrap. The manifest switch requires the previous
ETag. On failure check the served version before retrying. A readback failure after the switch
does not roll back S3. Recover by publishing a higher correctly signed version. No CDN invalidation
is required. The manifest is no-store, immutable installers have unique versioned names.
Check from another network before rollout. Never announce success on a failed check.

## Client enrollment

For later builds set NDG_DISTRIBUTION_URL to the verified Feed output before running
packaging/windows/stage.sh. Verify desktop/payload/update-feed.txt matches the output.
This is a public read URL only. Never embed credentials. Existing managed overrides take priority.

Stock 0.2.4 defaults to GitHub Releases. Original 0.2.5 has no default. These binaries cannot
discover a different domain unaided. After successful publication, generate the enrollment file:

~~~powershell
node --import tsx scripts/central-channel.mjs enroll $work
~~~

Distribute ONLY Enable-Neverdark-Updates.ps1 through an authenticated management system,
with organizational script signing as required. Run it as each intended Windows user with consent,
never as SYSTEM. It sets only the per-user NDG_UPDATE_FEED_URL, refuses conflicting settings
and requires sign-out/sign-in to refresh environment inheritance. Alternatively use a managed
per-user environment policy with the same URL. Do not change test flags or trust settings.
Unmanaged users require a trusted one-time enrollment or a newer installer with the URL built in.
After restart, Settings → Check for updates, review, download, install and finish the wizard.
Verify running version and retained data on a production-trust disposable client.
