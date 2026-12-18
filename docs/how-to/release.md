# Cut a Release

This guide covers when a D2S release is due, how its version number is chosen, and the steps to publish it.

A release is a `vX.Y.Z` git tag. Pushing the tag is what publishes: the `Images` workflow builds the Docker images for that version, points `:latest` at them, and drafts the GitHub Release. Nothing else has to be built or uploaded by hand.

## When to release

- **Every month.** On the first of the month the `Release check` workflow opens an issue listing what has merged since the last release, or updates the one already open. If there is an issue, cut a release that week.
- **Within three working days** of merging a security fix, or a fix for a regression in login, upload, or map tiles. [SECURITY.md](https://github.com/gdslab/data-to-science/blob/main/SECURITY.md) promises that fixes ship in the next tagged release, so that release should not wait for the month to end.
- **Right after a change to `docker-compose.quickstart.yml`** that has to ship with new image code. Until the next release, that file on `main` describes images that have not been published under a version.

## Choosing the version number

D2S follows [Semantic Versioning](https://semver.org/). The public surface is:

- The HTTP API under `/api/v1`: routes, methods, required parameters, response fields, API key behaviour, and the shape of signed tile URLs and of the tile signature headers.
- The operator contract: environment variables, the example compose files, the `d2s_admin` commands, and the promise that an upgrade is "check out the tag, pull or build, start".

| Bump | When | Example |
|------|------|---------|
| Major | A request that worked now fails or means something else, or a deployment fails to start or loses a function after the standard upgrade | A route is removed; a setting becomes required |
| Minor | Any `feat` pull request, a new optional setting, an added response field | A new endpoint; a migration that runs by itself |
| Patch | Everything else | Bug fixes, documentation, dependency updates |

Two rules keep major versions rare:

- **Deprecate before removing.** Keep the old route or behaviour working for at least one minor release, say so in that release's notes, and batch removals into one major release.
- **A security fix that only rejects requests that were never valid is not a breaking change.** List it under Security in the notes.

A pull request that needs a major bump carries `!` in its title (`feat(api)!: ...`) and fills in the Breaking Changes section of the pull request template. Those sections are the source for the release's upgrade notes.

## Where the version is written

Four files, all edited in the release pull request:

- `docker-compose.quickstart.yml`: the default in `${D2S_VERSION:-X.Y.Z}` on each `gdslab/d2s-*` image line. This is the one place the version has an effect: a checkout of the tag pulls exactly these images.
- `CITATION.cff`: `version` and `date-released`.
- `README.md` and `docs/tutorials/quickstart.md`: the tag in the `git clone --branch vX.Y.Z` command, so that new users start from the release.

The `Images` workflow refuses a release tag unless `docker-compose.quickstart.yml` and `version` in `CITATION.cff` match it. It does not check the clone commands. The `version` fields in `backend/pyproject.toml` and `frontend/package.json` are placeholders that nothing reads. Leave them alone.

## Steps

In the commands in this guide, `upstream` is your git remote for `gdslab/data-to-science`, and `vA.B.C` is the previous release.

1. **Decide the version** from the open `Release check` issue and the table above. The issue suggests a number from the pull request titles alone, so read the pull requests it marks as having upgrade notes first. To refresh the issue, run the `Release check` workflow by hand.

2. **Smoke-test what is on `main`**, from a working tree at `upstream/main`, so the quickstart file you test is the one being released. Every merge publishes `:edge` images:

    ```bash
    D2S_VERSION=edge docker compose -f docker-compose.quickstart.yml pull
    D2S_VERSION=edge python3 -m d2s_admin quickstart up
    ```

    Log in, upload a GeoTIFF, and check that raster and vector tiles draw.

3. **Open the release pull request**, titled `chore: release vX.Y.Z`. Set the new default on the six image lines in `docker-compose.quickstart.yml`, `version` and `date-released` in `CITATION.cff`, and the tag in the clone command in `README.md` and `docs/tutorials/quickstart.md`.

    Just before merging it, check anything else that has merged since step 1 against the table. If one of those changes needs a bigger bump, correct the version in this pull request first. Check `date-released` too: it has to be the day the tag is pushed, and the workflow does not check it.

4. **Merge it, then tag the merge commit straight away** and push the tag. Here `<sha>` is the merge commit GitHub shows on the merged pull request. Start by listing what that commit will release:

    ```bash
    git fetch upstream
    git log --oneline --merges --first-parent vA.B.C..<sha>
    ```

    If a pull request slipped in after your last check and needs a bigger bump, do not tag. Merge a second release pull request with the corrected version, and the corrected date if the day has changed, and start this step again with its merge commit. Otherwise:

    ```bash
    git tag vX.Y.Z <sha>
    git push upstream vX.Y.Z
    ```

    Tag that commit rather than `upstream/main`, which is a later commit if another pull request has merged in the meantime.

    Do not leave a gap here. Between the merge and the end of the workflow, the quickstart file on `main` names images that do not exist yet.

5. **Wait for the `Images` workflow.** It publishes `gdslab/d2s-app`, `d2s-api`, `d2s-proxy`, and `d2s-varnish` as `X.Y.Z`, moves `:latest`, and creates a draft release.

6. **Write the notes in the draft.** Fill in Highlights and Upgrade notes above the generated list of pull requests. Take the upgrade notes from the Breaking Changes section of each listed pull request, and credit anyone who reported a security issue fixed in this release.

7. **Smoke-test from the tag** in a clean checkout. First stop the step 2 stack with `python3 -m d2s_admin quickstart down` in that working tree, because it holds port 8000. Clone into a directory named for the version, not `data-to-science`: Compose names a stack's volumes after its directory, so a second checkout called `data-to-science` would start on the first one's database.

    ```bash
    git clone --branch vX.Y.Z https://github.com/gdslab/data-to-science d2s-vX.Y.Z
    cd d2s-vX.Y.Z
    python3 -m d2s_admin quickstart init
    python3 -m d2s_admin quickstart up
    python3 -m d2s_admin createsuperuser
    ```

    Then repeat the checks from step 2: log in, upload a GeoTIFF, and check that raster and vector tiles draw. This is the one test of the published images, and of anything that merged after step 2.

8. **Publish the draft release**, and close the `Release check` issue.

## Pre-releases

To rehearse a release, tag `main` as it is with a suffix:

```bash
git fetch upstream
git tag vX.Y.Z-rc.1 upstream/main
git push upstream vX.Y.Z-rc.1
```

No release pull request is needed. The workflow publishes `X.Y.Z-rc.1` images, leaves `:latest` where it is, and drafts a GitHub pre-release. Run it with `D2S_VERSION=X.Y.Z-rc.1`.

The suffix `dev` is refused, because `X.Y.Z-dev` is the tag of the proxy's dev variant for `X.Y.Z`.

## Image tags

| Tag | Moves | Meaning |
|-----|-------|---------|
| `X.Y.Z` | Never | The images built from the `vX.Y.Z` tag. `d2s-proxy` also has `X.Y.Z-dev`, the plain-HTTP variant the quickstart stack uses. |
| `latest` | On each stable release | The newest stable version. `d2s-proxy:dev` moves with it. |
| `edge` | On each merge to `main` | What is on `main` now. Not for deployments. |

## When something goes wrong

- **The `plan` job refuses the tag.** Nothing was published. Delete the tag, fix what the error names, and tag again.
- **One image fails to build.** Use "Re-run failed jobs". Images already published for that version are left alone.
- **The workflow itself is broken at the tag.** Fix it on `main`, then run `Images` by hand from `main` with the tag filled in and "Push the images" ticked.
- **A published release has a bug.** Do not move or reuse the tag. Fix it on `main` and cut a patch release.

## One-time setup

The `Images` workflow does nothing until these exist in the repository's Actions settings:

| Kind | Name | Value |
|------|------|-------|
| Variable | `IMAGE_NAMESPACE` | `gdslab` |
| Variable | `DOCKERHUB_USERNAME` | The Docker Hub account that owns the token |
| Secret | `DOCKERHUB_TOKEN` | An access token that can write to the four `gdslab/d2s-*` repositories |
