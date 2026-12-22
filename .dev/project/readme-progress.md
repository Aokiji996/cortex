# {{name}}

The progress pages of the Cortex workspace: what each project has reached, one page per date.

- `openspec/progress/<project>/<yy-mm-dd>.md` is one page: Markdown, with the component blocks
  (a chart, a picture comparison, a video, a 3D scene) written in it.
- `media/<project>/` holds that project's media: the pictures, videos, scenes and data its pages
  show. It is outside git and outside review. A page names one of them as `media/<file>`. The
  main checkout holds the folder; every worktree has a link to it.
- A page is written in a worktree and reviewed on the hub like any Markdown document, with its
  components drawn in place. The pages that are merged are read in the hub's Progress view, by
  project and date.
- A project's merged pages become a site of their own, with their media, by
  `~/.cortex/.dev/present/scripts/export <project>`, into
  `04-release/<project>-progress/`. An agent runs it, and only when master says so. Nothing is
  pushed or published.

Work on a page starts with `/cortex-write progress <project>` in a session at the workspace's top.
