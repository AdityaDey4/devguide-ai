// CI/CD for DevGuide AI.
// Every branch: the same checks as .github/workflows/ci.yml.
// main only: approve -> push Supabase migrations -> deploy to EC2 -> smoke test.
// Setup (credentials, server layout): docs/07-CI-Jenkins.md.
pipeline {
  agent any

  options {
    // A newer build of the same branch aborts the older one,
    // including one that is waiting for deploy approval.
    disableConcurrentBuilds(abortPrevious: true)
    timeout(time: 60, unit: 'MINUTES')
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    // Placeholders only: lint, typecheck, build and unit tests never talk to
    // Supabase. Real keys are never needed (or wanted) in CI.
    NEXT_PUBLIC_SUPABASE_URL      = 'http://127.0.0.1:54321'
    NEXT_PUBLIC_SUPABASE_ANON_KEY = 'ci-placeholder'
    SUPABASE_SERVICE_ROLE_KEY     = 'ci-placeholder'
    DATABASE_URL                  = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
    NEXT_TELEMETRY_DISABLED       = '1'

    DEPLOY_HOST   = 'devguide.adityadey.xyz'
  }

  stages {
    stage('Install') {
      steps {
        sh 'node --version && npm --version'
        sh 'npm ci --no-audit --no-fund'
      }
    }
    stage('Format') {
      steps { sh 'npm run format:check' }
    }
    stage('Lint') {
      steps { sh 'npm run lint' }
    }
    stage('Typecheck') {
      // Generates the route types (LayoutProps, PageProps) the typecheck needs.
      steps { sh 'npx next typegen && npm run typecheck' }
    }
    stage('Build') {
      steps { sh 'npm run build' }
    }
    stage('Test') {
      // Unit tests run offline (no database, no network).
      steps { sh 'npm test' }
    }

    stage('Approve deploy') {
      when { branch 'main' }
      steps {
        timeout(time: 15, unit: 'MINUTES') {
          input message: "Deploy ${env.GIT_COMMIT.substring(0, 12)} to ${env.DEPLOY_HOST}? Guides being generated will be stopped.",
                ok: 'Deploy'
        }
      }
    }

    stage('Migrate') {
      when { branch 'main' }
      environment {
        SUPABASE_ACCESS_TOKEN = credentials('supabase-access-token')
        SUPABASE_DB_PASSWORD  = credentials('supabase-db-password')
        SUPABASE_PROJECT_REF  = credentials('supabase-project-ref')
      }
      steps {
        // Applies only migrations the cloud project does not have yet.
        // Single quotes: the shell expands the secrets, not Groovy.
        sh 'npx -y supabase@3.4.0 db push --remote="$SUPABASE_PROJECT_REF" --password "$SUPABASE_DB_PASSWORD" --skip-vault --yes'
      }
    }

    stage('Deploy') {
      when { branch 'main' }
      steps {
        withCredentials([
          sshUserPrivateKey(credentialsId: 'ec2-ssh-key', keyFileVariable: 'SSH_KEY', usernameVariable: 'SSH_USER'),
        ]) {
          sh '''
            set -eu
            # Trust on first use: the first deploy saves the server's host key in
            # jenkins_home/.ssh/known_hosts; later deploys refuse a different key.
            mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
            SSH="ssh -i $SSH_KEY -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new $SSH_USER@$DEPLOY_HOST"
            REL="devguide/releases/$GIT_COMMIT"

            # Ship exactly the commit that passed CI (no git pull on the server).
            git archive --format=tar HEAD | gzip | $SSH "mkdir -p $REL && tar -xzf - -C $REL"

            # Build next to the running release, switch, health check, roll back on failure.
            $SSH "bash $REL/deploy/deploy.sh $GIT_COMMIT"
          '''
        }
      }
    }

    stage('Smoke test') {
      when { branch 'main' }
      steps {
        // Through DNS, nginx and HTTPS, as a user would reach it.
        sh 'curl -fsS -o /dev/null -w "https://$DEPLOY_HOST/login -> HTTP %{http_code}\\n" "https://$DEPLOY_HOST/login"'
      }
    }
  }

  post {
    success { echo "✅ ${env.BRANCH_NAME}: passed${env.BRANCH_NAME == 'main' ? ' and deployed' : ''}" }
    aborted { echo "⏹ ${env.BRANCH_NAME}: aborted (superseded, timed out or not approved)" }
    failure { echo "❌ ${env.BRANCH_NAME}: failed" }
  }
}
